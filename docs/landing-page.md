# How the landing page works

`/` is now the landing page (`public/landing.html`) and the ops console is at `/ops`. If `OPS_PASSWORD` is set, only the console and its API ask for it.

## The idea
Scrolling follows one delivery. The top of the page is the evening the delivery failed, and the bottom is the next morning. That is a single tall CSS gradient. A scooter drives down the road as you scroll.

## The parts
| Part | How it works |
|---|---|
| Smooth scrolling | Lenis, a small open-source library, saved in `public/site/` so the page does not depend on another website |
| Road | Each section has an invisible `.stop` marker. `buildRoad` joins the markers with curves, so the road adapts to any screen size |
| Scooter | `buildRoad` measures 401 points on the road. `drive` works out which height the scooter should be at and moves it 9% of the gap on every frame. `place` looks up the x position and angle |
| Orange line | One long dash the length of the road, slid along with `stroke-dashoffset` |
| Glass | `backdrop-filter: blur()`. The bright spot follows the pointer through two CSS variables, `--x` and `--y` |
| Hover on the reasons | The Anek font can change width. Hover changes `font-stretch` |
| Test chat buttons | They call `/api/ops/demo`, exactly like "Create test NDR" in the console |

## Questions you may be asked
- **Where do the numbers come from?** They are the counts by reason in the organisers' pilot data of 2,000 NDRs (see `discovery.md`). They are not results of this product.
- **Is the example chat real?** The agent's lines are its own templates for a made-up customer, copied into the page. If `src/replies.ts` changes, update them here too.
- **People who dislike motion?** With "reduce motion" on, Lenis is not started and the scooter jumps instead of gliding.
- **Why not React?** Three static pages do not need it, and there is no build step to explain.
