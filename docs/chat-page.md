# How the customer chat page works

Everything is in one file, `public/chat.html`: styles, page, then script. No framework, no build step.

## Why messages feel instant
The old page cleared the box, waited for the server to finish, then downloaded the whole chat again, and only then showed your message. Now your message goes on screen first and the server is called afterwards. This is called an **optimistic update**. The server is not faster because of it; the customer just no longer waits to see their own message.

## The marks beside a message
| Mark | Meaning | When it is set |
|---|---|---|
| Turning clock | On its way | You pressed send, the server has not answered |
| Two grey ticks | Saved | The server answered. It answers only after saving to the database |
| Two blue ticks | Answered | A reply comes after the message |
| Red ! and "Try again" | Not sent | The call failed and the message is not on the server |

Real WhatsApp also has a single tick (sent, but the phone is off). We have no phone in between, so there is no honest use for it.

## The script in five functions
- `makeBubble` builds one message. Text is added as text, never as HTML, so a customer cannot inject code.
- `draw` puts saved messages first and waiting ones after them. It reuses bubbles already on the page, so nothing flickers.
- `setStatus` writes `data-status` on a bubble. The CSS shows the matching icon.
- `load` reads the chat every 3 seconds (not while the tab is hidden). This brings in reminders and replies from the ops team.
- `sendNext` sends one waiting message at a time.

## Questions you may be asked
- **Three quick messages?** They wait in the `waiting` list and go one by one, so they arrive in order.
- **The reply is lost but the message was saved?** `load` checks the server before we say "not sent", so a "yes" is not sent twice in that case. If the server is still working when the check runs, pressing "Try again" can still send a second copy.
- **An old answer arrives late?** Messages are only ever added, so a list shorter than ours is old and is ignored.
- **Is the map live tracking?** No, it is only a background picture.
- **The glass effect?** `backdrop-filter: blur()` blurs what is behind a see-through box.
- **People who dislike motion?** `prefers-reduced-motion` switches all animations off.
