# How the landing page works

`/` is the landing page (`public/landing.html`) and the ops console is at `/ops`. If `OPS_PASSWORD` is set, only the console and its API ask for it.

## The idea
One short film runs behind the whole page: a courier finds nobody home, leaves with the parcel, and comes back the next morning to deliver it. Scrolling down moves the film forwards and scrolling up moves it backwards. The text tells the same story from the product's side.

## The colours
All three pages share one set: fog `#dde5ea`, ink `#101c26`, white glass and signal orange `#ff5a1f`, the courier's jacket. Orange marks the main action on the landing page, and only "a person is needed" in the console list.

## The parts
| Part | How it works |
|---|---|
| Smooth scrolling | Lenis, a small open-source library saved in `public/site/`, so the page does not depend on another website |
| Film pictures | The film is 203 still pictures in `public/site/film/` (102 taller ones in `small/` for phones). A canvas behind the page shows one at a time |
| `wanted` | Works out where the film should be. Each section has a `data-film` number from 0 (start) to 1 (end). Between two sections it takes the point in between |
| `follow` | Moves the film 16% of the remaining gap on every screen refresh, which makes it glide. It comes to rest on one whole picture, so a still view is always sharp |
| `paint` | Draws the current picture and the next one see-through on top, so you don't see steps between pictures |
| `loadFilm` | Loads every 8th picture first, then the rest. The first picture is also the canvas background, so something shows straight away |
| Phones | The film stays in the top half and the text scrolls up underneath it, so the courier is never covered |
| Test chat buttons | They call `/api/ops/demo`, exactly like "Create test NDR" in the console |

## Questions you may be asked
- **Where do the numbers come from?** They are the counts by reason in the organisers' pilot data of 2,000 NDRs (see `discovery.md`). They are not results of this product.
- **Is the example chat real?** The agent's lines are its own templates for a made-up customer, copied into the page. If `src/replies.ts` changes, update them here too.
- **Is the film real?** No. It is AI-generated from three 8-second clips, and the page always says so. It was cropped, joined, brightened a little and trimmed. It does not show this product being used.
- **Why pictures instead of a video file?** Jumping around inside a video while scrolling is jerky in many browsers. Separate pictures are instant once loaded. They cost about 6.6 MB on a laptop and 1.9 MB on a phone. With data saver on, only one still for each section loads.
- **What if the pictures don't load?** The first picture or the plain fog colour stays behind the text, and every button still works.
- **People who dislike motion?** With "reduce motion" on, Lenis is not started and the film does not glide. It only changes when they scroll.
- **Why no framework?** Three static pages do not need one, and there is no build step to explain.
