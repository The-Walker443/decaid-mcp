# Decaid MCP

**Talk to your espresso shots, right inside Decaid.**

Every shot your Decent DE1 pulls is already measured in fine detail: pressure,
flow, weight and temperature about four times a second, next to the targets the
profile asked for. [Decaid](https://github.com/decentespresso/decaid), Decent's
new control app, records all of it. This plugin runs **inside Decaid** and hands
that data to Claude (Claude Code, Claude Desktop, claude.ai or any
[MCP](https://modelcontextprotocol.io) client), so you can just ask: why a shot
ran sour, how two shots differ, what last month looked like. Claude can also
write back: rate a shot, adjust the grind, pick a profile or tune a copy of it
for a new bag, log the bag or its trip to the freezer, give a coffee a photo.

No server, no Docker, no database. Decaid is the only store, every answer is
read live from it, and the plugin installs from GitHub through Decaid's own
plugin mechanism. It works with any skin: Streamline, Beanie or another.

> **Independent community project.** This is not a Decent Espresso product.
> Decent makes the machine and Decaid; this plugin is an outside add-on that
> uses Decaid's public plugin and REST interfaces, written by someone who owns
> one of their machines. Nobody there endorses, reviews or supports it.

```
You:    Why was my shot this morning sour and bitter at the same time?

Claude: Sour and bitter together is uneven extraction, so I looked at the puck
        rather than the recipe.

        The machine did exactly what it was told: it tracked its pressure
        target to within 0.03 bar for the whole pour. The puck did not. Its
        resistance fell steadily, 0.62 per second across the 22 seconds of
        pour, the steepest band the diagnostics have. Water found a path and
        widened it, so part of the bed over-extracted while the rest barely got
        wet. That is your sour and bitter at once.

        The other channeling signs were quiet: no pressure dip after the peak,
        flow steady to 0.015 ml/s. Two more need the scale and could not be
        computed for this shot.

        One thing to correct, though: you noted it probably ran too hot. It
        ran 1.6 °C *below* target on average and 2.1 °C under at the worst
        point. Temperature was not your problem here.
```

That exchange is real, about shot `a0b7eb21`, and every number in it is what
this plugin's `get_shot` returns for that shot. None were typed by hand.

## What it can do

| Tool | What it answers |
|------|-----------------|
| `status` | Plugin and Decaid version, machine state, the tablet's rating scale |
| `list_shots` | Your shots, newest first, as compact metadata; filters by bean, batch, profile, text |
| `get_shot` | One shot with full diagnostics (see below), curve shape, profile summary; the raw curve on request |
| `compare_shots` | 2-4 shots side by side, with deltas and a notice when the profiles differ |
| `stats` | A period (for example `30d`, `4w`, or since a date): counts, dose, yield, ratio, grind settings per bean, ratings, top beans and profiles, batch usage |
| `list_beans` | Beans with their batches, roast age and active age (freezer time subtracted), notes, and how Beanie shows them (name, icon, photo); archived ones on request |
| `get_batch` | One batch with its frost history and latest shots; says when the batch or its bean is archived |
| `get_workflow` | What is set up right now: dose, yield, grind, batch, profile summary |
| `list_profiles` | The profiles on the tablet, your own first; which one runs now |
| `get_profile` | One profile in full (by name, of a shot, or the running one), and what can be tuned on it |
| `update_shot` | Rating (0-100 or 0-10, detected automatically) and notes |
| `set_workflow` | Grind setting, target dose, target yield, batch, and the profile, with confirmation that it reached the machine |
| `create_bean`, `update_bean` | Beans |
| `set_bean_appearance` | Beanie's display name, icon and photo of a coffee |
| `create_batch`, `update_batch` | Batches, including freezing and thawing |
| `clone_profile`, `update_profile` | A tuned copy of a profile, or a change to your own: brew temperature, stop weight, the main step's pressure or flow |

**Diagnostics per shot:**

- the machine's own phase markers (end of preinfusion and its source);
- the two pressure maxima;
- pour flow and its stability;
- temperature;
- first drops, checked against an untared scale;
- puck resistance (pressure / flow²) with its trend;
- five channeling indicators: pressure dip, flow instability, pump/scale flow
  divergence, early drops, resistance trend;
- profile compliance per control mode and per profile step.

The thresholds come from
[decentespresso-mcp](https://github.com/The-Walker443/decentespresso-mcp),
and this plugin computes the same numbers (checked by the test suite).

**Not included, by design:**

- editing a profile beyond brew temperature, stop weight and the main step's
  setpoint (that belongs in the tablet's editor), and deleting profiles;
- recipes (use your skin);
- notifications;
- an archive outside Decaid;
- shot time in `stats` (the shot list has no duration; `get_shot` and
  `compare_shots` have it);
- shots imported from the de1app (ids `de1app-...`), which are not shown.

## Install

The plugin installs from the `stable` branch. Replace `<tablet>` with your
tablet's address:

```bash
curl -X POST http://<tablet>:8080/api/v1/plugins/install/github-branch \
  -H 'content-type: application/json' \
  -d '{"repo": "The-Walker443/decaid-mcp", "branch": "stable"}'

# Installing does not start it. Enable it once:
curl -X POST http://<tablet>:8080/api/v1/plugins/decaid-mcp.reaplugin/enable
```

Updates arrive through Decaid's normal plugin update check whenever `stable`
moves. To remove the plugin:

```bash
curl -X DELETE http://<tablet>:8080/api/v1/plugins/decaid-mcp.reaplugin
```

## Connect

The endpoint is
`http://<tablet>:8080/api/v1/plugins/decaid-mcp.reaplugin/mcp`: Streamable
HTTP, plain JSON, no sessions.

**Claude Code**, in your local network:

```bash
claude mcp add --transport http decaid http://<tablet>:8080/api/v1/plugins/decaid-mcp.reaplugin/mcp
```

**Claude Desktop** and **claude.ai** add remote servers as custom connectors.
They need an HTTPS address that is reachable from Anthropic's side, so they
need the publishing setup below.

**Test** with the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli http://<tablet>:8080/api/v1/plugins/decaid-mcp.reaplugin/mcp --transport http --method tools/list
```

## Publishing outside your network: read this first

> **Port 8080 is Decaid's whole API, and it has no authentication.** The same
> port that serves this plugin also answers `PUT /api/v1/plugins/:id/source`,
> which installs and runs arbitrary code, and every read and write of your
> data. The plugin does not protect itself: neither Decaid nor MCP give it a
> way to do so on this port.

If you publish the endpoint (a tunnel or a reverse proxy):

1. **Pass only the path** `/api/v1/plugins/decaid-mcp.reaplugin/mcp`. Block
   everything else on that host.
2. **Enforce access in front of it**, for example with Cloudflare Access, proxy
   authentication, or an allowlist.

Examples:

- **Cloudflare Tunnel:** an ingress rule for the host with
  `path: ^/api/v1/plugins/decaid-mcp\.reaplugin/mcp$` to
  `http://<tablet>:8080`, a catch-all `http_status:404`, and a Cloudflare Access
  application on the host.
- **Caddy:** `handle /api/v1/plugins/decaid-mcp.reaplugin/mcp {
  reverse_proxy <tablet>:8080 }` inside a site that authenticates first, with
  `respond 404` for everything else.

The plugin does not check the `Origin` header, which the MCP specification asks
for as a guard against DNS rebinding. On this port it would protect nothing:
Decaid's unauthenticated API answers next to it anyway.

## Behaviour and limits

- **Busy machine.** While the machine brews, steams, pours hot water, rinses or
  runs maintenance, the following are refused with "ask again after the shot":
  `get_shot`, `compare_shots`, `stats` and every write tool. `status`,
  `list_shots`, `list_beans`, `get_batch` and `get_workflow` keep working.
  Plugins run on Decaid's main thread, and Decaid itself pauses about 200 ms
  for every page of shots it serves. When Decaid has no machine state (the
  machine is switched off, or Decaid is still connecting, about a minute after
  it starts), nothing is held back: nothing can brew under Decaid's control
  then. `status` says so in `machine.note`.
- **Main thread.** The plugin computes in slices of a few milliseconds and
  hands control back to Decaid in between. Measured on a tablet: at most
  6 ms per slice. A shot's full diagnostics take about 0.2 s, and four shots
  about 0.4 s.
- **`stats`** reads at most 500 shots per period (about 100 days at 5 shots a
  day) and says `truncated` when it stops there. With `compare_previous` it
  also reads the period before.
- **Ratings** are shown and written on the tablet's own scale. Decaid 0.8.6
  uses 0-100, and later versions use 0-10. The plugin finds out with a harmless
  probe request. On a 0-100 tablet, values 1-10 are refused when writing,
  because after Decaid's move to 0-10 they would read ten times too high.
- **Freezer data.** Beanie keeps freeze and thaw events in the batch's
  `extras.storageEvents`. DYE2 keeps `freezeDate`/`unfreezeDate`. The plugin
  reads the events first and writes both formats, so every app sees the same
  thing. A bare date (`2026-11-26`) keeps the time of day of the event it
  re-times, or the current time, in UTC, exactly as Beanie's date field does;
  the stored day is the day given. `active_age_days` needs a roast date and is
  `null` without one. A contradiction between them is shown, not hidden. Older freeze cycles
  are corrected in Beanie.
- **Archived beans and batches.** Decaid's lists leave them out, and so does
  `list_beans` unless `include_archived` is set. Deleting a coffee in Beanie
  only archives the bean; its batches stay. `get_batch` still finds them by id
  and says that they are archived.
- **Batch writes** keep other apps' keys in `extras`. Decaid replaces `extras`
  as a whole, so the plugin merges first.
- **Workflow batch.** Setting a batch also writes the coffee name and roaster.
  Decaid does not check that a batch exists, so the plugin does.
- **Profiles.** Selecting copies the whole profile into the workflow, as
  every skin does; Decaid then uploads it to the DE1 over Bluetooth. That
  upload has no completion signal in the API, so the plugin watches Decaid's
  log for up to 6 s and reports `machine.upload`: `confirmed`,
  `pending_connection` (DE1 off; Decaid uploads when it connects),
  `failed_retrying` or `unconfirmed`. Start the shot only after
  `confirmed`, or once the tablet shows the new profile.
  - Stop-at-weight is the workflow's `targetYield`. A profile's own weight is
    what a skin proposes when it switches to it; selecting a profile here does
    not change `targetYield`, and a difference is pointed out.
  - `clone_profile` and `update_profile` change three things only, the ones
    whose effect was verified on the machine: brew temperature (the main step
    lands on it, other steps keep their offsets), the profile's stop weight,
    and the main step's setpoint (the last step, if it is also the longest).
    Limits: 80-96 °C, 10-100 g, 10 bar, 8 ml/s.
  - Decaid's bundled profiles are never changed: clone them. A profile not
    made by this plugin is changed only with `allow_foreign`, which Claude is
    told to set only when you named that profile. Nothing is deleted.
  - Decaid's profile id is a hash of the brewing content: a change gives the
    profile a new id, and a copy must brew differently, not only carry another
    name. The plugin checks for an identical profile first, because Decaid
    answers a duplicate with the existing record and reports success.
  - Copies keep the values a skin stores with the source (Streamline: dose,
    yield, grind, brew temperature), and a temperature change updates the
    skin's brew temperature so the skin does not put the old one back.
  - A copy for a coffee is named "<roaster> – <bean>" when you give a bean.
- **Coffee photos** (Beanie 0.3.11 and later). Beanie keeps a coffee's display
  name, icon and photo in the bean's `extras.beanie`, so every batch of it
  looks the same. `set_bean_appearance` writes the same object the way Beanie
  does, and keeps other apps' keys in `extras`:
  - Sending a photo switches Beanie to the photo. Removing it, or choosing an
    icon, switches to the icon, and the photo stays saved for later. `mode`
    overrides both.
  - The photo is sent as a data URL or bare base64 (JPEG, PNG or WebP), at
    most 150,000 characters, which is Beanie's own limit.
  - **The plugin cannot shrink images** (the plugin runtime has no canvas, and
    it can only reach Decaid's API, so it cannot fetch an image URL either).
    Make a small thumbnail first: about 320 px on the longest edge, JPEG
    quality about 0.75, roughly 10,000-20,000 characters. Claude Code can do
    this from a local file with a short script (Pillow, ImageMagick or .NET
    `System.Drawing`) before calling the tool.
  - **Pass `image_sha256`**, the SHA-256 of the thumbnail file. The model
    copies the base64 into the call character by character, and long,
    repetitive stretches can arrive altered (tablet test: 19,160 characters
    arrived 5 characters longer; 11,848 arrived exact). With the hash, the
    photo is written only if its bytes match. Without it, a photo over 20,000
    characters gets a warning.
  - Every photo is decoded in full and checked in slices before anything is
    written: alphabet and padding, type from the first bytes, size from the
    header, and the structure to the end (JPEG markers and scan data up to the
    end marker, PNG chunk checksums, WebP sizes). A cut-off image fails that
    check; an image altered in the middle is only caught by the hash. Results
    never echo the image, only its type, size and what was verified.
  - `list_beans` reports `photo: "shown"` or `"saved, icon shown"` and does
    not send image data. Every saved photo still travels in Decaid's bean
    list, which the plugin parses in one piece. That costs a few
    milliseconds per photo on the tablet (estimated, not measured there).
- **Decaid versions.** Built against 0.8.6. Every read tool and the photo
  writes were checked against 0.9.3 (tablet test, 6 December 2026).
- **Skins.** The plugin works with Decaid's own data and does not need any
  skin: Streamline, Beanie or another. Beanie's additions (the frost event
  list, a coffee's name, icon and photo) are written next to Decaid's own
  fields, in `extras`, and other skins ignore them. Profile selection works
  the way skins do it (the profile object in the workflow), and a skin's
  per-profile values are kept.
- **Limits of Decaid 0.8.6:**
  - requests up to 1 MiB;
  - every call must finish within 30 s (the plugin stops itself at 25 s);
  - a request body that is not JSON is answered by Decaid with HTTP 500 before
    it reaches the plugin.

## Troubleshooting

| Symptom | Cause and fix |
|---------|---------------|
| `plugin with decaid-mcp.reaplugin not loaded` | Not enabled yet (see Install), or Decaid disabled it after three failed loads. Enable it again with `POST .../enable` or in Decaid's plugin settings |
| "The machine is busy" | Intended during shots and maintenance. Ask again afterwards |
| `truncated: true` in `stats` | More than 500 shots in the period. Ask for a shorter one |
| No answer at all | The tablet is off, Decaid is not running, or the network path is down. Decaid does not start by itself after a tablet reboot |

**Decaid after a tablet reboot:** start Decaid again. An autostart option on
the tablet (manufacturer setting, launcher or kiosk app) avoids this. The
plugin keeps no state that would need restoring.

## Development

```bash
node --test --test-concurrency=1 "test/*.test.mjs"
```

- `plugin.js` is hand-written and shipped as is, with no build step. Its
  sections are listed at the top of the file.
- Tests run against fixtures that are real, anonymised Decaid responses
  (`tools/capture-fixtures.mjs`).
- Parity with the Python reference comes from golden files
  (`tools/python-reference.py`).
- The main-thread budget test is anchored on timings measured on a tablet.
- `tools/load-probe.mjs` re-measures Decaid's responsiveness while the heavy
  tools run.

Design and measurements:

- [docs/plugin/ARCHITECTURE.md](docs/plugin/ARCHITECTURE.md)
- [docs/plugin-spike/REPORT.md](docs/plugin-spike/REPORT.md)
- [docs/plugin/TASK3-REPORT.md](docs/plugin/TASK3-REPORT.md)

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
