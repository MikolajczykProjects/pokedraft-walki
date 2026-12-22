# Battle server for PokéDraft (Pokémon Showdown + one plugin)

One click after a draft opens a running battle in Showdown's own client. Showdown's main server cannot do that (a link there can only open a
room), so we run Showdown's official server software with `pokedraft.ts`, a chat plugin. Nothing of Showdown is modified or copied into this repo.

1. `walka.js` (site) sends the drafted team to `wss://<host>/showdown/websocket` with `/pokedraftticket` and gets a short code.
2. It opens `https://<host as psim writes it>.psim.us/view-pokedraft-<code>`, served by Showdown.
3. The plugin sets the nick, loads the team, waits for the rival and starts the battle. Reload returns to it, both clicking again is a rematch.

**Host needs:** always reachable over HTTPS on port 443, websockets, about 256 MB RAM (measured 154 MB idle, one process). `Dockerfile` pins the
Showdown commit it was tested with. After hosting, set `SERWER` in `pokedraft-na-vercel/walka.js` to the host name; empty hides the button.

**Tests:** `node tools/walka_test.js <host[:port]> <out>` (seats, reload, stranger, broken link, doubles) and
`node tools/walka_klik_test.js <host[:port]> <out> <site>` (one real click per player). Local run: copy `pokedraft.ts` to
`server/chat-plugins/`, `config-pokedraft.js` appended to `config/config-example.js` as `config/config.js`, then `node build && node pokemon-showdown start --skip-build 8123`.

**Limits:** battles live in memory, a server restart ends them. A team that the format rejects is played as Custom Game.
Not tested yet: a server on the internet, a real phone, more than a few players at once, the Docker image itself.
