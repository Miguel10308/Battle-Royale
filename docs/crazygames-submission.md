# CrazyGames submission preparation: Última Queda

Status: preparation draft only. Nothing has been submitted to CrazyGames or published.

## Store listing draft

**Game title:** Última Queda

**Suggested short title/descriptor:** Última Queda: 3D Battle Royale

**Short description:**
Drop into a 3D battle royale, collect weapons and supplies, build ice walls, and fight to be the last player standing.

**Full description:**
Enter Última Queda, a browser-based 3D battle royale. Explore the map, collect weapons and supplies, watch the safe zone, and outlast rival fighters. Use ice walls for cover, customize your character, improve your rank, and earn rewards through matches and missions. Practice in training mode or try online rooms with friends.

**Suggested category:** Action / Shooter

**Suggested tags:** 3D, Battle Royale, Shooter, Survival, Multiplayer, Third-Person, Weapons, Online, Training

**Platform:** Browser / HTML5. Desktop and mobile touch controls are present in the current game; final compatibility still needs testing on the CrazyGames review build.

## How to play

### Desktop
- Move: W, A, S, D.
- Aim: move the mouse.
- Fire: left mouse button (hold).
- Aim mode: right mouse button.
- Jump: Space.
- Crouch: C.
- Reload: R.
- Switch weapon: 1 or 2.
- Pick up nearby item: E.
- Use medkit: H.
- Throw grenade: G.
- Place ice wall: V.
- Use character ability: Q.
- Emote: T.
- Pause: Esc.

### Mobile
- Left joystick: move.
- Drag on the play area: look around / aim.
- Fire button: hold to shoot; drag upward while holding to adjust aim.
- On-screen buttons: aim mode, jump, crouch, reload, switch weapon, medkit, grenade, ice wall, ability, and emotes.
- Pause button: open the pause/settings menu.

## Page assets to create before submission

- [ ] Game icon / square logo artwork, exported to the portal's required dimensions.
- [ ] Landscape cover image showing the actual game.
- [ ] At least three clean gameplay screenshots from the current build.
- [ ] Optional short gameplay trailer captured from the real game.
- [ ] Confirm the logo, screenshots, models, textures, sound, and music are original or properly licensed.
- [ ] Confirm the final title, description, tags, and supported platforms in the CrazyGames portal.

Do not use mock gameplay screenshots or AI artwork that misrepresents the actual game. Capture the real running game after the final build is ready.

## Technical readiness checklist

- [x] English is the default for new players; saved player language preferences are preserved.
- [x] HTML document language is English.
- [x] English title and search/social description metadata added.
- [x] Mobile renderer uses a lower pixel-ratio cap and disables antialiasing on coarse-pointer devices to reduce GPU load.
- [x] Early connection hints added for the two external script CDNs.
- [ ] Measure real cold-load time on a clean browser and a typical mobile connection.
- [ ] Confirm external dependencies load reliably and that the game still starts if an optional online service is unavailable.
- [ ] Test all desktop controls with keyboard and mouse in the final build.
- [ ] Test all touch controls on at least one Android phone and one iOS device if available.
- [ ] Check landscape and portrait behavior, pause/resume, audio, and fullscreen behavior.
- [ ] Run an independent first-time-player test and confirm the first minute is understandable.
- [ ] Check browser console and network errors in the final packaged build.
- [ ] Create and review the HTML5 package (intentionally deferred to the next stage).
- [ ] Upload through the CrazyGames developer portal and wait for review/approval.

## Important notes

- This document is a content draft and internal checklist, not a completed submission.
- No gameplay assets were fabricated or submitted.
- A successful JavaScript syntax check does not replace browser/device testing.
- The current changes are isolated in `feature/crazygames-preparacao`; the published `main` branch and Render deployment were not changed.
