#!/usr/bin/env python3
"""
Check the compiled FeatureLink TAKX plugin against the real TAKX Plugin API.

The plugin compiles against takx-api-stubs/ when no TAKX install is present. A stub whose
signature differs from TAKX in ANY part of the JVM method descriptor (including the return
type) still compiles, then fails inside TAKX with NoSuchMethodError when the app starts.
This happened once: IUISpaceManager.addComponent was stubbed as returning Object instead of
IToolbarButton.

This script lists every TAKX method the compiled plugin references (javap -v constant pool)
and looks up its exact descriptor in the TAKX javadoc, following inherited members.

Usage:
    ./gradlew classes
    python3 tools/check_takx_api.py <deployment-5.8.0-javadoc.jar> [build/classes/java/main]

Exit 0 when every reference resolves, 1 otherwise. Stdlib + a JDK (javap) only.
"""
import html
import os
import posixpath
import re
import subprocess
import sys
import tempfile
import zipfile

PRIM={'void':'V','boolean':'Z','byte':'B','char':'C','short':'S','int':'I','long':'J','float':'F','double':'D'}
cache={}
J=None
def href_to_fq(base, href):
    href=href.split('#')[0]
    if href.startswith('http'):
        m=re.search(r'/api/[^/]+/(.*)\.html$',href); return m.group(1) if m else None
    p=posixpath.normpath(posixpath.join(posixpath.dirname(base),href))
    return p[:-5]
def type_desc(frag, base, tvars):
    # frag: html for one type
    arr=frag.count('[]')+frag.count('...')
    frag_nogen=re.sub(r'&lt;.*&gt;','',frag,flags=re.S)
    frag_nogen=re.sub(r'(?s)<span class="type-parameters">.*?</span>','',frag_nogen)
    m=re.search(r'<a href="([^"]+)"',frag_nogen)
    txt=html.unescape(re.sub(r'<[^>]+>','',frag_nogen)).replace(' ',' ').strip()
    txt=re.sub(r'@\w+\s*','',txt).replace('[]','').replace('...','').strip()
    if m:
        fq=href_to_fq(base,m.group(1))
        # nested classes: Outer.Inner.html -> Outer$Inner
        d='L'+fq.replace('.','$')+';' if fq else '?'
    elif txt in PRIM: d=PRIM[txt]
    elif txt in tvars or re.fullmatch(r'[A-Z]',txt): d='Ljava/lang/Object;'  # erased type var (approx)
    else: d='?'+txt
    return '['*arr+d
def split_params(p):
    out=[];depth=0;cur=''
    for ch in re.split(r'(&lt;|&gt;|,)',p):
        if ch=='&lt;': depth+=1
        elif ch=='&gt;': depth-=1
        if ch==',' and depth==0: out.append(cur);cur=''
        else: cur+=ch
    if cur.strip(): out.append(cur)
    return out
def members(cls):
    if cls in cache: return cache[cls]
    p=os.path.join(J,cls+'.html')
    if not os.path.exists(p): cache[cls]=({},[]);return cache[cls]
    with open(p,encoding='utf-8') as fh:
        s=fh.read()
    base=cls+'.html'
    mem={}
    for m in re.finditer(r'class="member-signature">(.*?)</div>',s,re.S):
        sig=m.group(1)
        nm=re.search(r'<span class="element-name">([^<]+)</span>',sig)
        if not nm: continue
        name=nm.group(1)
        tv=set(re.findall(r'&lt;(\w+)',re.search(r'<span class="type-parameters">(.*?)</span>',sig).group(1))) if 'type-parameters' in sig else set()
        rt=re.search(r'<span class="return-type">(.*?)</span>',sig,re.S)
        pm=re.search(r'<span class="parameters">\((.*?)\)</span>',sig,re.S)
        params=[]
        if pm and pm.group(1).strip():
            for part in split_params(pm.group(1)):
                part=re.sub(r'(&nbsp;|\s)+\w+\s*$','',part.strip())
                params.append(type_desc(part,base,tv))
        if rt:
            desc='('+''.join(params)+')'+type_desc(rt.group(1),base,tv); mem.setdefault(name,set()).add(desc)
        else: # constructor
            mem.setdefault('<init>',set()).add('('+''.join(params)+')V')
    # enum constants / fields
    for f in re.finditer(r'<section class="detail" id="(\w+)">\s*<h3>\w+</h3>\s*<div class="member-signature">(.*?)</div>',s,re.S):
        pass
    sup=[]
    for h in re.finditer(r'id="(?:methods|fields)-inherited-from-class-([\w.]+)"',s):
        fq=h.group(1)
        # dotted FQ name: package lowercase segments, then Type(.Nested)
        parts=fq.split('.'); i=next(k for k,x in enumerate(parts) if x[:1].isupper())
        sup.append('/'.join(parts[:i])+'/'+'.'.join(parts[i:]))
    cache[cls]=(mem,sup); return cache[cls]
def find(cls,name,desc,seen=None):
    seen=seen or set()
    if cls in seen: return None
    seen.add(cls)
    mem,sup=members(cls)
    if desc in mem.get(name,set()): return cls
    for sc in sup:
        if sc and not sc.startswith('java/'):
            r=find(sc,name,desc,seen)
            if r: return r
    return None


def refs_from_classes(classes_dir):
    refs = set()
    for root, _, files in os.walk(classes_dir):
        for f in files:
            if not f.endswith(".class"):
                continue
            out = subprocess.run(["javap", "-v", os.path.join(root, f)],
                                 capture_output=True, text=True).stdout
            for line in out.splitlines():
                m = re.search(r"= (Methodref|InterfaceMethodref)\s+\S+\s+// (gov/tak\S+)", line)
                if m:
                    refs.add(m.group(1) + " " + m.group(2))
    return sorted(refs)


def main():
    global J
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    classes = sys.argv[2] if len(sys.argv) > 2 else "build/classes/java/main"
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(sys.argv[1]) as z:
            z.extractall(tmp)
        J = tmp
        bad = 0
        refs = refs_from_classes(classes)
        for r in refs:
            m = re.match(r'(Methodref|InterfaceMethodref) (gov/[\w/$]+)\.("?[\w<>]+"?):(\S+)', r)
            if not m:
                continue
            cls, name, desc = m.group(2), m.group(3).strip('"'), m.group(4)
            page = cls.replace("$", ".")
            if not find(page, name, desc):
                bad += 1
                mem, _ = members(page)
                print(f"MISMATCH {cls}.{name}{desc}\n         javadoc has: {sorted(mem.get(name, [])) or 'nothing by that name'}")
        print(f"{len(refs)} TAKX references checked, {bad} mismatch(es)")
        return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
