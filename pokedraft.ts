/**
 * PokéDraft hand-off — a chat plugin for an unmodified Pokémon Showdown server (copy it to server/chat-plugins/).
 *
 * On the click PokéDraft sends a ticket over the server's websocket (/pokedraftticket) and gets a short code back, then opens
 *   https://<our server>.psim.us/view-pokedraft-<code>   in Showdown's own client (its web server refuses paths over ~250 characters,
 * so the team cannot travel in the address). The ticket says who the player is and which team they drafted; as soon as both players
 * of a match are here the battle starts by itself: no account, no team builder, no import, no challenge.
 *
 * Ticket = base36( deflate-raw( JSON ) ), JSON = { k: match key, r: 0 | 1, s: secret of this side, n: nick, f: format id, t: team text }.
 */
import * as crypto from 'crypto';
import * as zlib from 'zlib';
import { Utils } from '../../lib';
import { Teams, TeamValidator } from '../../sim';

interface Side { name: string; userid: ID; secret: string; team: string; pageid: string }
interface Match { key: string; format: string; sides: [Side | null, Side | null]; roomid: RoomID | null; touched: number }
interface Ticket { k: string; r: number; s: string; n: string; f: string; t: string }

const matches = new Map<string, Match>();
const tickets = new Map<string, { t: Ticket, made: number }>();
const TTL = 2 * 60 * 60 * 1000;
const MAX_MATCHES = 2000;

function decode(text: string): Ticket | null {
	if (!text || text.length > 6000 || !/^[a-z0-9]+$/.test(text)) return null;
	try {
		// a leading 1 keeps the zero bytes at the front
		let big = 0n;
		for (const c of text) big = big * 36n + BigInt(parseInt(c, 36));
		const hex = big.toString(16);
		if (hex[0] !== '1') return null;
		const json = zlib.inflateRawSync(Buffer.from(hex.slice(1), 'hex'), { maxOutputLength: 20000 }).toString('utf8');
		const t = JSON.parse(json);
		if (typeof t.k !== 'string' || !/^[a-z0-9]{4,40}$/i.test(t.k) || (t.r !== 0 && t.r !== 1)) return null;
		if (typeof t.s !== 'string' || t.s.length < 6 || t.s.length > 40) return null;
		if (typeof t.n !== 'string' || typeof t.f !== 'string' || typeof t.t !== 'string') return null;
		return t;
	} catch {
		return null;
	}
}

function sweep() {
	const now = Date.now();
	for (const [key, m] of matches) if (now - m.touched > TTL) matches.delete(key);
	for (const [code, x] of tickets) if (now - x.made > TTL) tickets.delete(code);
}

function pickFormat(id: string) {
	const format = Dex.formats.get(id);
	return format.exists && !format.team && format.playerCount === 2 ? format : Dex.formats.get('gen9customgame');
}

/** The name both players know from PokéDraft; a digit is added when somebody else holds it on this server. */
function nameUser(user: User, wanted: string, side: Side | null): User | null {
	if (side && user.id === side.userid) return user;
	const base = wanted.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 15) || 'Trener';
	for (let i = 0; i < 30; i++) {
		const name = i ? `${base} ${i + 1}` : base;
		const id = toID(name) || `trener${i + 1}` as ID;
		if (id.startsWith('guest') || Users.isTrusted(id) || Users.get(id)) continue;
		if (user.forceRename(toID(name) ? name : `Trener ${i + 1}`, false)) return user;
	}
	return null;
}

function closePage(user: User, pageid: string) {
	for (const c of user.connections) {
		if (c.openPages?.has(pageid.replace(/^view-/, ''))) c.openPages.delete(pageid.replace(/^view-/, ''));
		c.send(`>${pageid}\n|deinit`);
	}
}

function start(m: Match): string | null {
	const [a, b] = m.sides;
	const users = [a, b].map(s => (s ? Users.get(s.userid) : null));
	if (!a || !b || !users[0]?.connected || !users[1]?.connected) return null;
	const doubles = Dex.formats.get(m.format).gameType === 'doubles';
	let format = pickFormat(m.format);
	if (!format.id.includes('customgame')) {
		const v = TeamValidator.get(format.id);
		const bad = [a, b].some(s => v.validateTeam(Teams.unpack(s.team))?.length);
		if (bad) format = Dex.formats.get(doubles ? 'gen9doublescustomgame' : 'gen9customgame');
	}
	const room = Rooms.createBattle({
		format: format.id,
		players: [{ user: users[0], team: a.team }, { user: users[1], team: b.team }],
		rated: false,
		challengeType: 'unrated',
		isPrivate: true,
	});
	if (!room) return null;
	m.roomid = room.roomid;
	closePage(users[0], a.pageid);
	closePage(users[1], b.pageid);
	return room.roomid;
}

const box = (title: string, text: string) =>
	`<div class="pad"><center><h2>${title}</h2><p>${text}</p></center></div>`;

export const commands: Chat.ChatCommands = {
	pokedraftticket(target, room, user, connection) {
		sweep();
		const t = decode(target.trim());
		let code: string | null = null;
		if (t && tickets.size < MAX_MATCHES * 3 && Teams.import(t.t)?.length) {
			code = crypto.randomBytes(10).toString('hex');
			tickets.set(code, { t, made: Date.now() });
		}
		connection.send(`|queryresponse|pokedraftticket|${JSON.stringify(code)}`);
	},
};

export const pages: Chat.PageTable = {
	pokedraft(query, user, connection) {
		this.title = 'PokéDraft';
		const t = tickets.get(query[0])?.t;
		if (!t) return box('Ten link nie działa / This link does not work', 'Wróć do PokéDraft i kliknij jeszcze raz. / Go back to PokéDraft and click again.');
		sweep();
		let m = matches.get(t.k);
		if (!m) {
			if (matches.size >= MAX_MATCHES) return box('Serwer jest pełny / Server is full', 'Spróbuj za kilka minut. / Try again in a few minutes.');
			m = { key: t.k, format: toID(t.f), sides: [null, null], roomid: null, touched: Date.now() };
			matches.set(t.k, m);
		}
		m.touched = Date.now();
		const old = m.sides[t.r];
		if (old && old.secret !== t.s) return box('To miejsce jest zajęte / This seat is taken', 'Otwórz swój własny link z PokéDraft. / Open your own link from PokéDraft.');
		const sets = Teams.import(t.t);
		if (!sets?.length || sets.length > 6) return box('Brak drużyny / No team', 'Wróć do PokéDraft i kliknij jeszcze raz. / Go back to PokéDraft and click again.');

		// The same player came back in a new tab or after a reload. Merging destroys the new user object, so it waits until the server
		// has finished with this request (doing it here crashed User.processChatQueue).
		const held = old && Users.get(old.userid);
		if (held && held !== user) {
			const pageid = `view-${this.pageid}`, match = m;
			old.pageid = pageid;
			setTimeout(() => {
				if (!user.connected || !connection.user) return;
				held.merge(user);
				Users.merge(held, user);
				user.destroy();
				const room = match.roomid ? Rooms.get(match.roomid) : null;
				if (room?.battle && !room.battle.ended) {
					void held.joinRoom(room, connection);
					closePage(held, pageid);
				} else {
					match.roomid = null;
					start(match);
				}
			}, 120);
			return box('Wracasz do walki… / Back to the battle…', '');
		}

		const me = nameUser(user, t.n, old);
		if (!me) return box('Nie udało się ustawić nicku / Could not set your name', 'Odśwież stronę. / Reload the page.');

		const running = m.roomid ? Rooms.get(m.roomid) : null;
		if (running?.battle && !running.battle.ended) { // reload in the middle of a fight
			m.sides[t.r] = { ...old!, userid: me.id, pageid: `view-${this.pageid}` };
			void me.joinRoom(running, connection);
			setTimeout(() => closePage(me, `view-${this.pageid}`), 50);
			return box('Wracasz do walki… / Back to the battle…', '');
		}
		if (running) { // the last battle is over: both click again = rematch
			m.roomid = null;
			m.sides = [null, null];
		}
		m.sides[t.r] = { name: me.name, userid: me.id, secret: t.s, team: Teams.pack(sets), pageid: `view-${this.pageid}` };
		const key = t.k;
		setTimeout(() => { // after this page has been sent
			const now = matches.get(key);
			if (now && !now.roomid) start(now);
		}, 60);
		return box(`Cześć, ${Utils.escapeHTML(me.name)}!`, 'Drużyna gotowa. Walka zacznie się sama, gdy rywal kliknie swój przycisk.<br /><br />Your team is ready. The battle starts by itself when your rival clicks too.');
	},
};
