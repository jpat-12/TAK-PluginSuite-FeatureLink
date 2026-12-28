# FeatureLink — Privacy and Data-Handling Statement

**Applies to:** the FeatureLink plugin suite — ATAK 5.6/5.7, WinTAK 5.6/5.7, CloudTAK,
TAKX 5.8, WebTAK, the FeatureLink config site, TAK Portal, Infra-TAK.
**Status of this document:** it describes the software **as it actually behaves today**,
including behaviour that is a problem. Nothing here is aspirational.

> **Read §2 and §6 before you enable PLI auto-send.** This software transmits a responder's
> real-time position to a third-party commercial cloud service, where it stays until someone
> deletes it.

Audit provenance: this document closes **C-35** (adjudicated CRITICAL, governance) and
records the PLI-retention coverage gap from checklist Appendix F §5.

---

## 1. Who this affects

FeatureLink is used by Civil Air Patrol and other public-safety and SAR organisations. The
people whose data it handles are **responders in the field** — often volunteers, frequently
minors in CAP cadet programmes, and in some incidents people whose whereabouts are
operationally sensitive.

The suite does not collect data about members of the public. It collects data about the
people operating it.

---

## 2. What leaves the device

### 2.1 Position Location Information (PLI) auto-send

When an operator configures a **PLI Feature Layer** and enables auto-send, the client
transmits the operator's position to the configured ArcGIS Feature Service **every 30
seconds**, for as long as the plugin is running.

The interval is fixed in code and is not user-adjustable:
`FeatureLinkDropDownReceiver.startPliScheduler()` schedules `sendPliUpdate` at
`scheduleAtFixedRate(..., 0, 30, TimeUnit.SECONDS)`.

Each transmission writes an ArcGIS point feature whose geometry is the operator's
latitude/longitude in WGS-84 (`wkid: 4326`), plus the following **24 attributes**. This list
is taken from the code, not from documentation — ATAK
`ArcGISRestClient.buildPliAttributes()` (ATAK and TAKX), WinTAK `ArcGisFeatureService`, and CloudTAK
`arcgisRest.ts` all build the **identical** schema:

| Field | Type | What it contains | Sensitivity |
|---|---|---|---|
| `uid` | string | The device's TAK unique identifier | **Persistent device identifier** — links every position report from this device together, across incidents |
| `source_system` | string | `ATAK`, `WinTAK`, `CloudTAK`, `TAKX` or `WebTAK` | Reveals the operator's platform |
| `source_layer` | string | Origin layer, when the feature was relayed | Low |
| `source_objectid` | string | Origin object id, when relayed | Low |
| `cot_type` | string | Cursor-on-Target type (e.g. `a-f-G-U-C`) | Reveals affiliation and unit role |
| `tak_callsign` | string | The device callsign | **Directly identifies the operator** in most CAP/SAR deployments |
| `tak_icon` | string | Iconset path for the marker | Low |
| `tak_remarks` | string | The operator's free-text remarks on their own marker | **Unbounded free text — may contain anything the operator typed** |
| `group_name` | string | TAK team colour / group | Reveals team structure |
| `group_role` | string | TAK role (Team Lead, Medic, RTO, …) | Reveals individual function |
| `latitude` | double | WGS-84 latitude | **Precise location** |
| `longitude` | double | WGS-84 longitude | **Precise location** |
| `hae` | double | Height above ellipsoid | Location |
| `ce` | double | Circular error (horizontal accuracy, metres) | Reveals GPS quality |
| `le` | double | Linear error (vertical accuracy, metres) | Reveals GPS quality |
| `time` | epoch ms | Position timestamp | **Location + time = movement pattern** |
| `start_time` | epoch ms | CoT validity start | Timing |
| `stale_time` | epoch ms | CoT staleness (send time + 30 s) | Timing |
| `sent_toFL_time` | epoch ms | When FeatureLink transmitted it | Timing |
| `sent_by_user` | string | **The ArcGIS account username** that authenticated | **Directly identifies the account holder** |
| `how` | string | CoT provenance (`m-g` = machine/GPS) | Low |
| `sync_status` | string | Always `synced` | None |
| `last_synced` | epoch ms | Sync timestamp | Timing |
| `raw_cot_xml` | string | The raw CoT XML, when supplied | **May carry any CoT detail the caller passed** |

Taken together this is a **continuously updating, individually attributable record of a named
responder's location, team, role and free-text notes, at 30-second granularity.**

### 2.2 Send-item-to-layer and Mission Package share

Separately from auto-send, an operator can push a **selected map item** to a feature layer,
or share a layer configuration. These use the same 24-field schema and transmit whatever the
selected item contains — which may be another person's marker, not the operator's own.

On WinTAK the operator can also send their **edit of a downloaded feature** (a moved marker,
a changed name or remarks) back to the row it came from. This overwrites that row in ArcGIS for
everyone who uses the layer, so it is always confirmed first, and only the moved point and the
single columns the name and remarks were read from are written.

**WebTAK** can also change, move, add and delete features in a layer, when the layer allows it. It
finds TAK items to send by asking the TAK Server the operator is signed in to for what it heard in
the last hours (24 at most). Its position comes from the browser or from a place the operator picks,
goes out every 30 seconds until they stop it or close the tab, and is not sent when the browser knows
it only to more than 1 km.

### 2.3 Update check

When it starts, each app asks GitHub (`api.github.com`) for the latest FeatureLink release, so it can say
when a newer version of that app is out. TAK Portal, infra-TAK and the config site do this from the browser when
their FeatureLink page opens (on the config site only for admins), and WebTAK when its panel opens. The request is the same from every app. It holds no callsign, position, account or
device ID, but GitHub does see the internet address it came from. Without a connection nothing happens.
There is no setting to turn it off; blocking `api.github.com` on your network stops it.

### 2.4 Background map on the config site

The layer setup page of the config site draws the layer's markers over a background map. The person's
browser asks for that map's pictures directly from the U.S. Geological Survey (`basemap.nationalmap.gov`),
a United States government server. Each request names one square of the map, so the server learns
**which area is being looked at**, which is the area the layer covers, and the internet address it came from.
It gets no marker, name, value, layer address, account or cookie, and not the address of your site.
An uploaded file works the same: the file stays on your site, but the area it covers can be told from the map squares.

Nothing is requested before a layer is loaded and its map is on screen. In `ConfigSite/.env`,
`FEATURELINK_MAP_TILES=off` turns the background map off, and an address there uses your own map server
instead. Do one of these if the area itself is sensitive.

### 2.5 What is *not* transmitted

- No contacts list, no message history, no chat.
- No device telemetry, analytics, crash reporting or usage metrics — the suite contains no
  analytics SDK of any kind.
- Nothing is sent to the FeatureLink authors or to any FeatureLink-operated server. There is
  no FeatureLink backend. Apart from the update check and the background map above, traffic goes to the ArcGIS endpoint
  **the operator configured** and to the TAK server the client is already connected to.

---

## 3. Where it goes

**Destination: an Esri ArcGIS hosted feature service — a third-party commercial cloud.**

Which one depends on configuration:

| Deployment | Destination | Who can read it |
|---|---|---|
| **ArcGIS Online** (`*.arcgis.com`) | Esri's multi-tenant public cloud, hosted on infrastructure Esri controls | Esri, your ArcGIS organisation administrators, and anyone the layer is shared with |
| **ArcGIS Enterprise** (self-hosted portal) | Infrastructure **you** control | Your organisation only |
| **ArcGIS Location Platform** | Esri's cloud | As above |

If your organisation's threat model does not permit responder location data on
Esri-controlled infrastructure, **use ArcGIS Enterprise, or do not enable PLI auto-send.**

Data handling once it reaches ArcGIS is governed by **Esri's** terms, privacy policy and
data-processing agreements, not by this project. FeatureLink is a client. Review Esri's
terms — including data residency, sub-processors and government-access provisions — before
enabling PLI for an operational deployment.

### 3.1 The sharing-level hazard

> ### ⚠️ NEVER SET A PLI LAYER TO "PUBLIC" (SHARED WITH EVERYONE)
>
> ArcGIS layer sharing is set **in ArcGIS, not in FeatureLink**. FeatureLink cannot detect,
> warn about, or override it.
>
> A PLI feature layer shared publicly publishes **the live positions, callsigns, teams,
> roles and ArcGIS usernames of every responder feeding it** to the open internet, queryable
> by anyone who finds the service URL, with no authentication. ArcGIS service URLs are
> discoverable — they are indexed, they appear in referrer logs, and they are guessable
> within an organisation.
>
> For a SAR incident this is a direct personal-safety exposure for responders, and for CAP
> operations involving cadets it is a child-safety exposure.

**Required configuration for any PLI layer:**

- Sharing level: **Owner** or **Organisation**. Never *Everyone (public)*.
- Never enable *Allow anonymous access* / *Public data collection* on a PLI layer.
- Do not place a PLI layer in a public Web Map, public Dashboard, public Experience Builder
  app, or any public group. Sharing a *map* that contains the layer can expose the layer.
- Audit the layer's sharing after every ArcGIS platform upgrade and after any group
  membership change.
- Treat the service URL itself as sensitive; do not paste it into public issue trackers,
  screenshots or QR codes that leave the organisation.

**Verify before every operational use:**
`https://<your-service-url>/0?f=json` opened in a logged-out private browser window must
return an authentication error. If it returns layer metadata, the layer is public — stop and
fix the sharing level before any responder enables auto-send.

---

## 4. What is stored on the device

| Platform | What is stored | Where | Protection |
|---|---|---|---|
| **ATAK 5.6 / 5.7** | OAuth access + refresh token, ArcGIS username, portal URL, PLI layer URL, saved layers, display configs | Android `SharedPreferences`, app-private storage | App-private (OS-enforced, other apps cannot read it). **Not additionally encrypted at rest** — `EncryptedSharedPreferences` is not used, so the values are readable on a rooted device or from an unencrypted backup |
| **WinTAK 5.6 / 5.7** | Same | Windows user profile, via `SettingsStore` | **DPAPI**, `DataProtectionScope.CurrentUser` with additional entropy — decryptable only by the same Windows user on the same machine. This is the strongest of the three |
| **TAKX 5.8** | ArcGIS username, portal URL, OAuth client ID and refresh token (`auth.json`); saved layers, display configs and PLI settings (`settings.json`). The access token is kept in memory only | `~/.takx/FeatureLink/` in the user's home folder | Owner-only file permissions where the OS supports them (POSIX); on Windows it relies on the user profile's default ACL. **Not encrypted at rest** |
| **CloudTAK** | Portal URL in `localStorage`; refresh token and username in **`sessionStorage`** | Browser storage for the CloudTAK origin | Plaintext, and readable by any script running on that origin. `sessionStorage` is per-tab and cleared when the tab closes, which bounds exposure — but **this remains the weakest of the three**, and any cross-site-scripting flaw in the CloudTAK origin reads it |

**WebTAK** keeps the layer list, display configs, their icons, the callsign, the portal URL, the PLI layer URL and a random browser ID in `localStorage`, unencrypted. Both ArcGIS tokens are kept in memory only and are gone when the tab closes or reloads.

**On-device PLI breadcrumb history** is capped at **5 points** (`MAX_HISTORY = 5` in both
`PliHistoryOverlay.java` and `cot.ts`), is held in memory / on the map only, and is discarded
when the plugin restarts. It is never uploaded as history.

**This on-device cap does not limit what has already been sent to the cloud.** See §6.

---

**WinTAK reads the Downloads folder for FeatureLink handoff files.** To receive a TAK Portal
"Open in WinTAK" config, the WinTAK plugin watches the operator's Downloads folder for new files
ending in `.featurelinkshare`. It reads no other file there, and every such file is shown to the
operator for approval before anything is added.

**TAK Portal's desktop buttons leave a file on the computer.** "Open in TAKX" and "Open in
WinTAK" save the layer config as a `.featurelinkshare` file, normally in the Downloads folder. It
holds the same JSON as Download (the layer's URL, name and display settings); no sign-in token or
position is added. It stays there until someone deletes it. The file goes only from TAK Portal to the
signed-in user's browser. TAKX does not watch the folder: it reads the file only when the operator
picks it with Open file….

**The FeatureLink config site stores what people save there:** configs, uploaded files and icon sets,
with the username of whoever made them, in the `featurelink_data` Docker volume on your server. Its
log records who saved, shared or deleted a config, with their IP address. Sign-ins are kept in memory
and end after 8 hours. The site passes nothing on, except the icon requests it makes to ArcGIS. The background map
on its setup page is requested by the browser (§2.4).

## 5. Retention — what actually happens

**On the device:** the 5-point breadcrumb, cleared on restart. Saved layers, display configs
and settings persist until the plugin is uninstalled or its data cleared.

**In the ArcGIS hosted feature layer** — this is the part that matters:

Each client remembers the `objectId` of the PLI feature it created and thereafter **updates
that same row in place** rather than appending a new one
(`ArcGISRestClient.addPliFeature` → store `objectId` → `updatePliFeature`). So under normal
operation the layer holds **one current row per device**, not a growing track.

That is the design intent. Three things break it:

1. **ArcGIS editor tracking / archiving.** If the hosted feature layer has *Keep track of
   edits* or archiving enabled — a per-layer ArcGIS setting FeatureLink neither sets nor
   reads — then **every 30-second update is retained server-side as a historical edit**. The
   result is a complete, timestamped movement track of every responder, retained under
   whatever policy the ArcGIS organisation has (often: forever). FeatureLink cannot detect
   this and gives no warning.
2. **Orphaned rows on layer change.** `setPliLayerUrl()` clears the remembered `objectId`
   whenever the operator points PLI at a different layer. The row previously written to the
   old layer is **never deleted** — it is simply abandoned, frozen at the operator's last
   reported position, and remains there indefinitely.
3. **Orphaned rows on failure.** If an update fails, the client clears the remembered
   `objectId` and adds a **fresh** row on the next tick. The previous row is left behind.

---

## 6. Keeping or deleting what you sent

ATAK, WinTAK, TAKX and CloudTAK have **Keep or Delete My Position** on the PLI tab, and WebTAK has it on
its Position tab. Both choices stop
sending.

- **Keep** leaves your last position on the layer. Incident command may need to see it, or use it in the
  after action review.
- **Delete** removes every row with this device's ID from the current layer, including rows left behind by
  a failed send. It can't be undone.

What Delete does **not** do:

- It works on the layer FeatureLink is set to now. Switch back to an older layer first to clear that one.
- It removes this device's rows only. In CloudTAK and WebTAK that means this browser with this ArcGIS account. A team lead can't clear everyone else's from FeatureLink.
- It doesn't remove items sent with "Send item to layer", or copies other people already downloaded.
- If the layer has editor tracking or archiving on, ArcGIS may keep the old positions in its history.
- The layer must allow deleting. Layers made by FeatureLink do. If yours doesn't, FeatureLink says that
  your position was not deleted.

There is still no automatic expiry. The `stale_time` attribute is a display hint for TAK apps, and does not
make ArcGIS delete anything.

**For an organisation:**

1. Use a **dedicated PLI layer per incident**. After the review, delete the layer to remove everything.
2. **Do not enable editor tracking or archiving** on a PLI layer unless your organisation has
   consciously decided to retain responder movement history and has a written retention
   schedule for it.
3. Assign an owner responsible for post-incident deletion, with a deadline, in the incident
   action plan. Decide with them who keeps positions for the review.
4. Disable PLI auto-send when it is not operationally needed. It is off by default and
   requires deliberate configuration.

---

## 7. Consent and operator control

- **PLI auto-send is off by default** and requires the operator to configure a layer URL and
  enable it. It never starts on its own.
- Sign-in uses **OAuth 2.0 with PKCE**. FeatureLink never sees or stores the operator's
  ArcGIS password.
- An operator can stop transmission at any time by disabling auto-send or signing out.
  **Stopping transmission does not remove data already sent**; §6 says how to.
- Configuration can arrive from a QR code, a deep link or a shared config file. Any config
  that sets a PLI endpoint changes **where a responder's position is sent** — treat an
  unexpected FeatureLink config exactly as you would treat an unexpected link, and never
  accept one from an untrusted source.

---

## 8. Guidance for deploying organisations

Before an operational deployment:

1. Decide **ArcGIS Online vs ArcGIS Enterprise** on the basis of whether responder location
   may reside on Esri-controlled infrastructure. Record the decision.
2. Set and verify the PLI layer sharing level (§3.1). Verify with the logged-out check.
3. Decide and record a **retention period**, and name the person responsible for deletion:
   each person can delete their own rows (§6), but clearing the whole layer is an ArcGIS task.
4. Decide whether editor tracking / archiving is enabled, and record why.
5. Tell responders, before they enable it, what is transmitted and to whom. §2.1 is written
   to be usable directly in a briefing.
6. For CAP: confirm this is consistent with CAPR 110-1 and your wing's information-handling
   policy, and with cadet-protection requirements where minors are involved.

---

## 9. Contact

Privacy questions and data-handling concerns: see the contact in `SECURITY.md`.

To report a **privacy incident** — a PLI layer discovered public, responder data exposed —
follow the vulnerability-disclosure process in `SECURITY.md`. Do not open a public issue
containing a live service URL or responder data.

---

*Last reviewed: 2026-08-03. This document is maintained alongside the code; a change that
alters what data leaves the device, or where it goes, must update this file in the same pull
request — enforced by the checklist in `.github/pull_request_template.md`.*
