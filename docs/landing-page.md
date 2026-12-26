# How the landing page works

`/` is the landing page (`public/landing.html`) and the ops console is at `/ops`. If `OPS_PASSWORD` is set, only the console and its API (`/api/ops/...`) ask for it. Someone who closes the password box at `/ops` sees a short page that explains why, still with status 401.

## The idea
A courier's work happens on a street map, so the page sits on one. The orange line is the delivery route. The first thing a visitor sees is a real recording of the chat booking a delivery, next to two buttons: start a test chat, or open the ops console.

## The colours
They come from the map: pale land `#e4edf2`, river blue `#93c7e4`, dark ink `#101c26` and route orange `#ff5a1f`. Orange marks the main action. The chat page uses the same map.

## The parts
| Part | How it works |
|---|---|
| Map | Two drawings, `public/site/map-day.svg` and `map-night.svg` (about 25 KB each). It is an invented city, not a real place |
| Glass | See-through white plus `backdrop-filter: blur`, which blurs whatever is behind the panel. It only looks like glass because the map is behind it |
| Recording | `public/site/chat.mp4`, 15 seconds, no sound. `loadVideo` downloads it and plays it from memory |
| Three parts under the buttons | Each button has `data-from`, the second where that part of the recording starts. `showPart` fills the orange line. Clicking a part jumps the recording there |
| Five reasons | Each block's width is its count (`flex: 757`, `flex: 462` and so on), so the row is also a chart. Hovering makes a block wider |
| Languages | `showChat` swaps the example chat. Two tiny fonts hold only the letters of the big Hindi and Tamil words |
| Console picture | A screenshot of the real console filled with made-up customers |
| Test chat buttons | They call `/api/demo`, which needs no password. It makes an English test delivery for one of the five reasons and returns only the chat id. All visitors together get 3 a minute, so the TMS limit stays free for real replies. If the sandbox cannot create a delivery, `src/demo.ts` uses an open one from the TMS that has no chat yet; if there is none, the page says the test system is down |

## Questions you may be asked
- **Is the recording real?** Yes. It was recorded on 22 Dec 2026 against the live system with a test delivery, at normal speed. The typing was done by a script. If the chat changes, record it again.
- **Why download the video first?** Safari only plays a video if the server can send it in pieces (range requests). Cloudflare's static files don't do that. The file is small, so downloading all of it is simpler than adding server code.
- **Where do the numbers come from?** They are the counts by reason in the organisers' pilot data of 2,000 NDRs (see `discovery.md`). They are not results of this product.
- **Is the example chat real?** The agent's lines are its own templates for a made-up customer, copied into the page. If `src/replies.ts` changes, update them here too.
- **People who dislike motion?** With "reduce motion" on, the recording waits for the play button and the hover movements are off.
- **Why no framework or animation library?** Three static pages do not need one, and there is no build step to explain.
