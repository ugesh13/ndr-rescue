# How the landing page works

`/` is the landing page (`public/landing.html`) and the ops console is at `/ops`. If `OPS_PASSWORD` is set, only the console and its API ask for it.

## The idea
A parcel is stuck inside a block of glass. The block is cut into five pieces, one for each reason a delivery fails. Scrolling opens the block and frees the parcel.

## The colours
All three pages share one set: fog `#dde5ea`, ink `#101c26`, white glass and signal orange `#ff5a1f`. Orange marks the main action on the landing page, and only "a person is needed" in the console list.

## The parts
| Part | How it works |
|---|---|
| Smooth scrolling | Lenis, a small open-source library saved in `public/site/`, so the page does not depend on another website |
| 3D scene | `web/scene.js`, made with Three.js. Run `npm run build:scene` after editing it. That bundles it into `public/site/scene.min.js` |
| Movement | `POSES` holds one camera distance, position, rotation and "how open" value per section. `wanted` blends the two sections nearest the middle of the screen. `draw` moves 8% of the gap on every frame, which makes it smooth |
| Glass pieces | Each piece is the part of the block closest to its own seed point. `corners` finds where three flat planes meet, and those points are the piece's corners |
| Hover on a reason | `data-shard` on the button says which glass piece moves out and turns orange |
| Film | Scrolling does not play a video. It picks one still picture (158 on a laptop, 79 on a phone) and draws it on a canvas, so it also runs backwards. If no picture loads, the 3D scene shows instead |
| Test chat buttons | They call `/api/ops/demo`, exactly like "Create test NDR" in the console |

## Questions you may be asked
- **Where do the numbers come from?** They are the counts by reason in the organisers' pilot data of 2,000 NDRs (see `discovery.md`). They are not results of this product.
- **Is the example chat real?** The agent's lines are its own templates for a made-up customer, copied into the page. If `src/replies.ts` changes, update them here too.
- **What if the browser has no 3D?** The text, buttons and links still work. Only the scene is missing.
- **People who dislike motion?** With "reduce motion" on, Lenis is not started and the scene does not drift or glide.
- **Is the film real?** No. It is AI-generated from three 8-second clips, and the page says so while it plays. It was joined, brightened a little and trimmed. It does not show this product being used.
- **Why pictures instead of a video file?** Jumping around inside a video while scrolling is jerky in many browsers. Separate pictures are instant once loaded. They cost about 5.8 MB on a laptop and 1.6 MB on a phone, and start loading only when you scroll near them. With data saver on, only four load.
- **What does the 3D cost?** About 145 KB compressed. The judges' API and the console do not load it.
- **Why no framework?** Three static pages do not need one. Only the 3D file has a build step.
