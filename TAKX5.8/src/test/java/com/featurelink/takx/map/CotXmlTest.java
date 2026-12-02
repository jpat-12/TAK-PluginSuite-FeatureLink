package com.featurelink.takx.map;

import org.junit.jupiter.api.Test;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class CotXmlTest {

    private static Document parse(String xml) throws Exception {
        DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
        f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        return f.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    void markerEventIsWellFormedAndCarriesTheFeature() throws Exception {
        MapBridge.Marker m = new MapBridge.Marker("uid-1", "a-f-G-U-C", "Alpha <1> & \"co\"",
                "line1\nline2\u0001", 38.5, -90.25, Double.NaN, null, "", true);
        Document d = parse(CotXml.marker(m, 0L));
        Element ev = d.getDocumentElement();
        assertEquals("event", ev.getTagName());
        assertEquals("uid-1", ev.getAttribute("uid"));
        assertEquals("a-f-G-U-C", ev.getAttribute("type"));
        assertEquals("1970-01-01T00:00:00.000Z", ev.getAttribute("time"));
        Element pt = (Element) ev.getElementsByTagName("point").item(0);
        assertEquals(38.5, Double.parseDouble(pt.getAttribute("lat")));
        assertEquals(-90.25, Double.parseDouble(pt.getAttribute("lon")));
        assertEquals(9999999.0, Double.parseDouble(pt.getAttribute("hae")));
        Element contact = (Element) ev.getElementsByTagName("contact").item(0);
        assertEquals("Alpha <1> & \"co\"", contact.getAttribute("callsign"));
        assertEquals("line1\nline2", ev.getElementsByTagName("remarks").item(0).getTextContent());
    }

    @Test
    void signatureIgnoresTimeButTracksContent() {
        MapBridge.Marker a = new MapBridge.Marker("u", "a-u-G", "A", "", 1, 2, 3, null, "", true);
        MapBridge.Marker b = new MapBridge.Marker("u", "a-u-G", "A", "", 1, 2.5, 3, null, "", true);
        assertEquals(CotXml.signature(a), CotXml.signature(a));
        assertNotEquals(CotXml.signature(a), CotXml.signature(b));
    }
}
