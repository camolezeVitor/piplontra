/**
 * Regras do jogo — funções puras que mutam o `State` no lugar.
 * Ação inválida = `throw new Error('MENSAGEM PRO JOGADOR')`.
 * Regra de ouro: validar TUDO antes de mutar, pra um erro nunca deixar o estado pela metade.
 * Portadas do PlayersService/MapService do front.
 */
import { randomUUID } from 'crypto';
import {
    ApparelSlot, EnemyLootEntry, GameMap, Item, LootEntry, MapEffectType, MapObject, PERKS, Player, Quest, Recipe, SpecialStat, State, Trade, TradeSide, User,
    WEAPON_AMMO_TYPE_TO_AMMO_LABEL, createCombatConfig, createEmptyGameMap, createLootEntry, createPlayer, createQuest, createTurn, xpRequiredForLevel,
} from './models';

// ---- utilitários ----

export function patchById<T extends { id: string }>(list: T[], id: string, changes: Partial<T>, keep: (keyof T)[] = []): T {
    const target = list.find(x => x.id === id);
    if (!target) throw new Error('NÃO ENCONTRADO');
    const preserved = Object.fromEntries(['id', ...keep].map(k => [k, target[k as keyof T]]));
    Object.assign(target, changes ?? {}, preserved);
    return target;
}

export function findPlayer(s: State, id: string): Player {
    const player = s.players.find(p => p.id === id);
    if (!player) throw new Error('JOGADOR NÃO ENCONTRADO');
    return player;
}

export function findItem(s: State, id: string): Item {
    const item = s.items.find(i => i.id === id);
    if (!item) throw new Error('ITEM INEXISTENTE');
    return item;
}

const owned = (p: Player, itemId: string) => p.inventory.find(e => e.itemId === itemId)?.quantity ?? 0;
const byLabel = (s: State, label: string) => s.items.find(i => i.label === label);
const positive = (n: number) => Number.isFinite(n) && n > 0;

// ---- inventário ----

export function addToInventory(p: Player, itemId: string, quantity: number): void {
    const entry = p.inventory.find(e => e.itemId === itemId);
    if (entry) entry.quantity += quantity;
    else p.inventory.push({ itemId, quantity });
}

export function setItemQuantity(p: Player, itemId: string, quantity: number): void {
    if (quantity <= 0) return removeFromInventory(p, itemId);
    const entry = p.inventory.find(e => e.itemId === itemId);
    if (entry) entry.quantity = quantity;
    else p.inventory.push({ itemId, quantity });
}

export function removeFromInventory(p: Player, itemId: string): void {
    p.inventory = p.inventory.filter(e => e.itemId !== itemId);
}

// ---- atributos (mestre) ----

export function damage(s: State, playerId: string, amount: number): void {
    if (!positive(amount)) return;
    const p = findPlayer(s, playerId);
    p.hp = Math.max(0, p.hp - amount);
}

export function spendAp(s: State, playerId: string, amount: number): void {
    if (!positive(amount)) return;
    const p = findPlayer(s, playerId);
    p.ap = Math.max(0, p.ap - amount);
}

export function adjustRads(s: State, playerId: string, amount: number): void {
    if (!Number.isFinite(amount)) return;
    const p = findPlayer(s, playerId);
    p.rads = Math.max(0, p.rads + amount);
}

export function adjustCoins(s: State, playerId: string, amount: number): void {
    if (!Number.isFinite(amount)) return;
    const p = findPlayer(s, playerId);
    p.coins = Math.max(0, p.coins + amount);
}

/** Mestre: soma (ou subtrai) HP, sempre dentro de 0..maxHp. */
export function adjustHp(s: State, playerId: string, amount: number): void {
    if (!Number.isFinite(amount)) return;
    const p = findPlayer(s, playerId);
    p.hp = Math.min(p.maxHp, Math.max(0, p.hp + amount));
}

/** Mestre: soma (ou subtrai) AP, sempre dentro de 0..maxAp. */
export function adjustAp(s: State, playerId: string, amount: number): void {
    if (!Number.isFinite(amount)) return;
    const p = findPlayer(s, playerId);
    p.ap = Math.min(p.maxAp, Math.max(0, p.ap + amount));
}

/** Mestre: positivo = `addXp` (sobe de nível); negativo tira XP do nível atual, sem rebaixar. */
export function adjustXp(s: State, playerId: string, amount: number): void {
    if (!Number.isFinite(amount) || amount === 0) return;
    if (amount > 0) return addXp(s, playerId, amount);
    const p = findPlayer(s, playerId);
    p.xp = Math.max(0, p.xp + amount);
}

/** Mestre tira a pilha inteira do inventário (desequipa se estava equipado). */
export function removeFromPlayer(s: State, playerId: string, itemId: string): void {
    const p = findPlayer(s, playerId);
    removeFromInventory(p, itemId);
    unequipIfGone(p, itemId);
}

/** Mestre define a quantidade; 0 tira do inventário (e desequipa). */
export function setPlayerItemQuantity(s: State, playerId: string, itemId: string, quantity: number): void {
    const p = findPlayer(s, playerId);
    setItemQuantity(p, itemId, quantity);
    unequipIfGone(p, itemId);
}

// ---- progressão ----

export function addXp(s: State, playerId: string, amount: number): void {
    if (!positive(amount)) return;
    const p = findPlayer(s, playerId);
    p.xp += amount;
    while (p.xp >= xpRequiredForLevel(p.level)) {
        p.xp -= xpRequiredForLevel(p.level);
        p.level += 1;
        p.specialPoints += 1;
        p.perkPoints += 1;
    }
}

export function allocateSpecial(s: State, playerId: string, stat: SpecialStat): void {
    const p = findPlayer(s, playerId);
    if (p.specialPoints <= 0) throw new Error('SEM PONTOS DE SPECIAL');
    if (!(stat in p.special)) throw new Error('ATRIBUTO INVÁLIDO');
    p.specialPoints -= 1;
    p.special[stat] += 1;
}

export function choosePerk(s: State, playerId: string, perkId: string): void {
    const p = findPlayer(s, playerId);
    if (p.perkPoints <= 0) throw new Error('SEM PONTOS DE PERK');
    const def = PERKS.find(perk => perk.id === perkId);
    if (!def) throw new Error('PERK INEXISTENTE');
    const rank = p.perkRanks[perkId] ?? 0;
    if (rank >= def.maxRank) throw new Error('RANK MÁXIMO');
    p.perkPoints -= 1;
    p.perkRanks[perkId] = rank + 1;
}

// ---- turnos ----

/** Quem age num turno: um player (pelo token dele no mapa) ou um inimigo (o próprio objeto, o Mestre joga). */
export interface Actor {
    kind: 'player' | 'enemy';
    /** `Player.id` ou id do objeto inimigo. */
    id: string;
    /** Objeto do mapa que anda/ataca. '' = player sem token no mapa. */
    tokenId: string;
    label: string;
}

export const turnActive = (s: State) => !!(s.turn.playerId || s.turn.enemyId);

export function playerToken(s: State, playerId: string): MapObject | undefined {
    return s.map.objects.find(o => o.type === 'player' && o.playerId === playerId);
}

/** O ator da vez, ou null em exploração. */
export function currentActor(s: State): Actor | null {
    if (s.turn.playerId) {
        const p = s.players.find(pl => pl.id === s.turn.playerId);
        return p ? { kind: 'player', id: p.id, tokenId: playerToken(s, p.id)?.id ?? '', label: p.label } : null;
    }
    if (s.turn.enemyId) {
        const o = s.map.objects.find(obj => obj.id === s.turn.enemyId);
        return o ? { kind: 'enemy', id: o.id, tokenId: o.id, label: o.label || 'INIMIGO' } : null;
    }
    return null;
}

/**
 * Roda de turnos: jogadores ativos com token no mapa (na ordem da lista) e
 * depois os inimigos visíveis do mapa (na ordem do mapa).
 */
export function turnOrder(s: State): Actor[] {
    const players: Actor[] = s.players
        .filter(p => !p.inactive)
        .map(p => ({ p, token: playerToken(s, p.id) }))
        .filter(({ token }) => !!token)
        .map(({ p, token }) => ({ kind: 'player', id: p.id, tokenId: token!.id, label: p.label }));
    const enemies: Actor[] = s.map.objects
        .filter(o => o.type === 'enemy' && !o.hidden)
        .map(o => ({ kind: 'enemy', id: o.id, tokenId: o.id, label: o.label || 'INIMIGO' }));
    return [...players, ...enemies];
}

/** Começa o turno do ator: AP cheio, plano zerado, e a mira (overwatch) que ele tinha deixado expira. */
function startTurn(s: State, actor: Actor): void {
    let ap: number;
    if (actor.kind === 'player') {
        const p = findPlayer(s, actor.id);
        p.ap = p.maxAp;
        ap = p.maxAp;
    } else {
        ap = s.map.objects.find(o => o.id === actor.id)?.maxAp ?? s.combat.enemyAp;
    }
    s.turn = {
        ...s.turn,
        playerId: actor.kind === 'player' ? actor.id : null,
        enemyId: actor.kind === 'enemy' ? actor.id : null,
        ap,
        plan: [],
        queue: [],
        pending: null,
        overwatch: s.turn.overwatch.filter(o => !actor.tokenId || o.tokenId !== actor.tokenId),
    };
}

export function setTurn(s: State, playerId: string): void {
    const p = findPlayer(s, playerId);
    if (p.inactive) throw new Error('JOGADOR INATIVO.');
    startTurn(s, { kind: 'player', id: p.id, tokenId: playerToken(s, p.id)?.id ?? '', label: p.label });
}

/** Mestre dá a vez a um inimigo do mapa. */
export function setEnemyTurn(s: State, enemyId: string): void {
    const o = s.map.objects.find(obj => obj.id === enemyId);
    if (!o || o.type !== 'enemy') throw new Error('NÃO É INIMIGO');
    startTurn(s, { kind: 'enemy', id: o.id, tokenId: o.id, label: o.label || 'INIMIGO' });
}

/**
 * Passa pro próximo da roda (ver `turnOrder`); do último volta pro primeiro e
 * sobe a rodada. Se o da vez saiu do tabuleiro, segue a partir da posição dele
 * na ordem completa (todos os players, depois todos os inimigos).
 */
export function nextTurn(s: State): void {
    if (!s.players.length) throw new Error('NINGUÉM PRA JOGAR');
    const order = turnOrder(s);
    if (!order.length) throw new Error('NENHUM JOGADOR NO TABULEIRO.');
    const full = [
        ...s.players.map(p => `player:${p.id}`),
        ...s.map.objects.filter(o => o.type === 'enemy').map(o => `enemy:${o.id}`),
    ];
    const key = (a: { kind: string; id: string }) => `${a.kind}:${a.id}`;
    const now = s.turn.playerId ? `player:${s.turn.playerId}` : s.turn.enemyId ? `enemy:${s.turn.enemyId}` : null;
    const current = now ? full.indexOf(now) : -1;
    if (!now || current === -1) {
        if (now && s.turn.enemyId) s.turn.round += 1; // o inimigo da vez morreu: inimigos são os últimos da roda
        startTurn(s, order[0]);
        return;
    }
    const next = order.find(a => full.indexOf(key(a)) > current);
    if (!next) s.turn.round += 1;
    startTurn(s, next ?? order[0]);
}

export function endTurns(s: State): void {
    s.turn = createTurn();
}

/** O jogador arrasta o token do PRÓPRIO personagem no mapa (o turno é checado no `commands`). */
export function moveOwnToken(s: State, playerId: string, objectId: string, x: number, y: number): void {
    const object = s.map.objects.find(o => o.id === objectId);
    if (!object || object.type !== 'player' || object.playerId !== playerId) throw new Error('ESSE OBJETO NÃO É SEU.');
    object.x = Math.round(Number(x) || 0);
    object.y = Math.round(Number(y) || 0);
}

// ---- escolha de personagem ----

/** Cada jogador tem no máximo um personagem; o Mestre não tem nenhum. */
function assertCanOwn(s: State, user: User): void {
    if (user.isMaster) throw new Error('O MESTRE NÃO TEM PERSONAGEM.');
    if (s.players.some(p => p.userId === user.id)) throw new Error('VOCÊ JÁ TEM UM PERSONAGEM.');
}

/** O jogador assume um personagem livre. Atômico: quem chega primeiro leva. */
export function claimPlayer(s: State, user: User, playerId: string): void {
    const p = findPlayer(s, playerId);
    if (p.userId === user.id) return;
    if (p.userId) throw new Error('ESSE PERSONAGEM JÁ TEM DONO.');
    assertCanOwn(s, user);
    p.userId = user.id;
}

/**
 * Troca de personagem numa operação só: valida o novo ANTES de soltar o atual,
 * então nunca fica sem personagem e nunca pega um que já tem dono.
 */
export function switchPlayer(s: State, user: User, playerId: string): void {
    if (user.isMaster) throw new Error('O MESTRE NÃO TEM PERSONAGEM.');
    const target = findPlayer(s, playerId);
    if (target.userId === user.id) return;
    if (target.userId) throw new Error('ESSE PERSONAGEM JÁ TEM DONO.');
    for (const p of s.players) if (p.userId === user.id) p.userId = null;
    target.userId = user.id;
}

/** O jogador cria o próprio personagem (quando nenhum livre serve). */
export function createOwnPlayer(s: State, user: User, partial: Partial<Player>): void {
    assertCanOwn(s, user);
    if (partial?.id && s.players.some(p => p.id === partial.id)) throw new Error('ID DUPLICADO');
    const label = String(partial?.label ?? '').trim() || user.nickname || user.username;
    s.players.push(normalizePlayer({ ...partial, label, userId: user.id }));
}

// ---- SPECIAL definido pelo mestre ----

export function setSpecial(s: State, playerId: string, stat: SpecialStat, value: number): void {
    const p = findPlayer(s, playerId);
    if (!(stat in p.special)) throw new Error('ATRIBUTO INVÁLIDO');
    p.special[stat] = Math.min(10, Math.max(1, Math.round(Number(value) || 1)));
}

export function setSpecialPoints(s: State, playerId: string, value: number): void {
    findPlayer(s, playerId).specialPoints = Math.max(0, Math.round(Number(value) || 0));
}

// ---- equipar ----

export function equipWeapon(s: State, playerId: string, itemId: string | null): void {
    findPlayer(s, playerId).equippedWeaponId = itemId;
}

export function equipApparel(s: State, playerId: string, slot: ApparelSlot, itemId: string | null): void {
    const p = findPlayer(s, playerId);
    if (itemId) p.equippedApparel[slot] = itemId;
    else delete p.equippedApparel[slot];
}

/** Desequipa o item se o jogador não tiver mais nenhuma unidade dele. */
function unequipIfGone(p: Player, itemId: string): void {
    if (owned(p, itemId) > 0) return;
    if (p.equippedWeaponId === itemId) p.equippedWeaponId = null;
    for (const slot of Object.keys(p.equippedApparel) as ApparelSlot[]) {
        if (p.equippedApparel[slot] === itemId) delete p.equippedApparel[slot];
    }
}

// ---- usar / vender / craftar ----

export function useAid(s: State, playerId: string, itemId: string): void {
    const p = findPlayer(s, playerId);
    const item = findItem(s, itemId);
    if (item.category !== 'aid') throw new Error('ITEM INVÁLIDO');
    const qty = owned(p, itemId);
    if (qty <= 0) throw new Error('SEM ESTOQUE');
    p.hp = Math.max(0, Math.min(p.maxHp, p.hp + (item.hp ?? 0)));
    p.rads = Math.max(0, p.rads + (item.rads ?? 0));
    setItemQuantity(p, itemId, qty - 1);
}

export function useWeapon(s: State, playerId: string): 'fired' | 'no-ammo' {
    const p = findPlayer(s, playerId);
    const weapon = p.equippedWeaponId ? s.items.find(i => i.id === p.equippedWeaponId) : undefined;
    if (!weapon) throw new Error('NENHUMA ARMA EQUIPADA');
    const ammoLabel = weapon.ammoType ? WEAPON_AMMO_TYPE_TO_AMMO_LABEL[weapon.ammoType] : undefined;
    const ammo = ammoLabel ? s.items.find(i => i.label === ammoLabel && i.category === 'ammo') : undefined;
    if (!ammo) return 'fired';
    const qty = owned(p, ammo.id);
    if (qty <= 0) return 'no-ammo';
    setItemQuantity(p, ammo.id, qty - 1);
    return 'fired';
}

export function sell(s: State, playerId: string, itemId: string, quantity = 1): void {
    if (!positive(quantity)) throw new Error('QUANTIDADE INVÁLIDA');
    const p = findPlayer(s, playerId);
    const item = findItem(s, itemId);
    const qty = owned(p, itemId);
    if (qty < quantity) throw new Error('SEM ESTOQUE');
    p.coins += item.value * quantity;
    setItemQuantity(p, itemId, qty - quantity);
    unequipIfGone(p, itemId);
}

export function craft(s: State, playerId: string, recipeId: string): void {
    const p = findPlayer(s, playerId);
    const recipe = s.recipes.find(r => r.id === recipeId);
    if (!recipe) throw new Error('RECEITA INEXISTENTE');

    const inputs = recipe.inputs.map(i => ({ item: byLabel(s, i.itemLabel), quantity: i.quantity }));
    if (inputs.some(i => !i.item || owned(p, i.item.id) < i.quantity)) throw new Error('FALTAM INSUMOS');

    for (const { item, quantity } of inputs) {
        setItemQuantity(p, item!.id, owned(p, item!.id) - quantity);
        unequipIfGone(p, item!.id);
    }
    for (const output of recipe.outputs) {
        const item = byLabel(s, output.itemLabel);
        if (item) addToInventory(p, item.id, output.quantity);
    }
}

// ---- loot ----

export function addLootBatch(s: State, items: EnemyLootEntry[], source = ''): void {
    for (const { itemId, quantity } of items ?? []) s.loot.push(createLootEntry({ itemId, quantity, source }));
}

/** Pega a pilha inteira, ou só `quantity` unidades dela (o resto fica no chão). */
export function claimLoot(s: State, lootId: string, playerId: string, quantity?: number): void {
    const p = findPlayer(s, playerId);
    const entry = s.loot.find(l => l.id === lootId);
    if (!entry) throw new Error('JÁ PEGARAM');
    const take = quantity === undefined || quantity === null ? entry.quantity : Math.floor(Number(quantity));
    if (!positive(take)) throw new Error('QUANTIDADE INVÁLIDA');
    if (take > entry.quantity) throw new Error('NÃO TEM TUDO ISSO');
    addToInventory(p, entry.itemId, take);
    entry.quantity -= take;
    if (entry.quantity <= 0) s.loot = s.loot.filter(l => l.id !== lootId);
}

// ---- trocas entre jogadores ----

/** Mestre controla qualquer personagem; o jogador, só o próprio. */
export function assertControls(s: State, user: User, playerId: string): Player {
    const p = findPlayer(s, playerId);
    if (!user.isMaster && p.userId !== user.id) throw new Error('ESSE PERSONAGEM NÃO É SEU.');
    return p;
}

function normalizeSide(s: State, side: Partial<TradeSide> | undefined): TradeSide {
    const merged = new Map<string, number>();
    for (const entry of side?.items ?? []) {
        const quantity = Math.floor(Number(entry?.quantity));
        if (!positive(quantity)) throw new Error('QUANTIDADE INVÁLIDA');
        findItem(s, entry.itemId);
        merged.set(entry.itemId, (merged.get(entry.itemId) ?? 0) + quantity);
    }
    const coins = Math.floor(Number(side?.coins ?? 0));
    if (!Number.isFinite(coins) || coins < 0) throw new Error('TAMPAS INVÁLIDAS');
    return { items: [...merged].map(([itemId, quantity]) => ({ itemId, quantity })), coins };
}

function hasSide(p: Player, side: TradeSide): boolean {
    return p.coins >= side.coins && side.items.every(e => owned(p, e.itemId) >= e.quantity);
}

function transfer(from: Player, to: Player, side: TradeSide): void {
    from.coins -= side.coins;
    to.coins += side.coins;
    for (const { itemId, quantity } of side.items) {
        setItemQuantity(from, itemId, owned(from, itemId) - quantity);
        unequipIfGone(from, itemId);
        addToInventory(to, itemId, quantity);
    }
}

/** Propõe uma troca. Quem propõe precisa ter o que oferece agora (o pedido só é conferido ao aceitar). */
export function proposeTrade(s: State, user: User, payload: Partial<Trade>): Trade {
    const from = assertControls(s, user, String(payload?.fromPlayerId));
    const to = findPlayer(s, String(payload?.toPlayerId));
    if (from.id === to.id) throw new Error('NÃO DÁ PRA TROCAR CONSIGO MESMO.');
    if (from.inactive || to.inactive) throw new Error('JOGADOR INATIVO.');
    const offer = normalizeSide(s, payload.offer);
    const request = normalizeSide(s, payload.request);
    if (!offer.items.length && !offer.coins && !request.items.length && !request.coins) throw new Error('TROCA VAZIA.');
    if (!hasSide(from, offer)) throw new Error('VOCÊ NÃO TEM O QUE ESTÁ OFERECENDO.');
    const trade: Trade = { id: randomUUID(), fromPlayerId: from.id, toPlayerId: to.id, offer, request, createdAt: Date.now() };
    s.trades.push(trade);
    return trade;
}

function findTrade(s: State, tradeId: string): Trade {
    const trade = s.trades.find(t => t.id === tradeId);
    if (!trade) throw new Error('TROCA NÃO ENCONTRADA.');
    return trade;
}

/** O destinatário aceita: confere os dois lados de novo e troca tudo de uma vez (ou nada). */
export function acceptTrade(s: State, user: User, tradeId: string): void {
    const trade = findTrade(s, tradeId);
    const to = assertControls(s, user, trade.toPlayerId);
    const from = findPlayer(s, trade.fromPlayerId);
    if (!hasSide(from, trade.offer)) throw new Error(`${from.label} NÃO TEM MAIS O QUE OFERECEU.`);
    if (!hasSide(to, trade.request)) throw new Error('VOCÊ NÃO TEM O QUE FOI PEDIDO.');
    transfer(from, to, trade.offer);
    transfer(to, from, trade.request);
    s.trades = s.trades.filter(t => t.id !== tradeId);
}

/** Recusar (destinatário) ou cancelar (quem propôs) — qualquer um dos dois lados, ou o Mestre. */
export function rejectTrade(s: State, user: User, tradeId: string): void {
    const trade = findTrade(s, tradeId);
    const sides = [trade.fromPlayerId, trade.toPlayerId].map(id => s.players.find(p => p.id === id));
    if (!user.isMaster && !sides.some(p => p?.userId === user.id)) throw new Error('ESSA TROCA NÃO É SUA.');
    s.trades = s.trades.filter(t => t.id !== tradeId);
}

// ---- mapa ----

export function moveObjects(s: State, moves: { id: string; x: number; y: number }[]): void {
    for (const { id, x, y } of moves ?? []) {
        const object = s.map.objects.find(o => o.id === id);
        if (object) Object.assign(object, { x, y });
    }
}

/** Tira todos os objetos e views do mapa — fundo, nome, luz e efeitos ficam. */
export function clearMap(s: State): void {
    s.map.objects = [];
    s.map.views = [];
    s.turn.overwatch = [];
}

export function removeObjects(s: State, ids: string[]): void {
    const set = new Set(ids ?? []);
    s.map.objects = s.map.objects.filter(o => !set.has(o.id));
    s.turn.overwatch = s.turn.overwatch.filter(o => !set.has(o.tokenId));
}

export function damageEnemy(s: State, id: string, amount: number): void {
    const object = s.map.objects.find(o => o.id === id);
    if (!object) throw new Error('NÃO ENCONTRADO');
    if (object.type !== 'enemy') throw new Error('NÃO É INIMIGO');
    if (!positive(amount)) return;
    object.hp = Math.max(0, (object.hp ?? 0) - amount);
    if (object.hp > 0) return;
    addLootBatch(s, object.loot ?? [], object.label || 'Inimigo');
    removeObjects(s, [id]);
}

export function setAmbientLight(s: State, value: number): void {
    s.map.ambientLight = Math.min(100, Math.max(0, Math.round(Number(value) || 0)));
}

export function toggleEffect(s: State, type: MapEffectType): void {
    const effects = s.map.effects;
    s.map.effects = effects.includes(type) ? effects.filter(e => e !== type) : [...effects, type];
}

// ---- catálogo / cascatas ----

export function updateItem(s: State, id: string, changes: Partial<Item>): void {
    const oldLabel = findItem(s, id).label;
    const item = patchById(s.items, id, changes, ['category']);
    if (item.label === oldLabel) return;
    for (const recipe of s.recipes) {
        for (const entry of [...recipe.inputs, ...recipe.outputs]) {
            if (entry.itemLabel === oldLabel) entry.itemLabel = item.label;
        }
    }
}

export function removeItem(s: State, id: string): void {
    s.items = s.items.filter(i => i.id !== id);
    for (const p of s.players) {
        removeFromInventory(p, id);
        unequipIfGone(p, id);
    }
    s.loot = s.loot.filter(l => l.itemId !== id);
    s.trades = s.trades.filter(t => ![...t.offer.items, ...t.request.items].some(e => e.itemId === id));
    for (const object of s.map.objects) {
        if (object.loot) object.loot = object.loot.filter(l => l.itemId !== id);
    }
}

export function removePlayer(s: State, id: string): void {
    s.players = s.players.filter(p => p.id !== id);
    if (s.turn.playerId === id) s.turn = createTurn();
    s.trades = s.trades.filter(t => t.fromPlayerId !== id && t.toPlayerId !== id);
    for (const quest of s.quests) quest.playerIds = (quest.playerIds ?? []).filter(pid => pid !== id);
}

// ---- normalização (dados antigos/incompletos ganham os defaults atuais) ----

export function normalizePlayer(p: Partial<Player> & { isYou?: unknown }): Player {
    const { isYou: _isYou, ...rest } = p;
    const base = createPlayer();
    return {
        ...base,
        ...rest,
        special: { ...base.special, ...(rest.special ?? {}) },
        equippedApparel: { ...(rest.equippedApparel ?? {}) },
        perkRanks: { ...(rest.perkRanks ?? {}) },
        inventory: rest.inventory ?? [],
    } as Player;
}

export function normalizeQuest(q: Partial<Quest>): Quest {
    return { ...createQuest(), ...q, playerIds: q.playerIds ?? [] };
}

export function normalizeCombat(c: Partial<State['combat']> | undefined): State['combat'] {
    const base = createCombatConfig();
    return { ...base, ...(c ?? {}), costs: { ...base.costs, ...(c?.costs ?? {}) } };
}

export function normalizeMap(m: Partial<GameMap> | undefined): GameMap {
    return { ...createEmptyGameMap(), ...(m ?? {}) };
}

// ---- migração do localStorage ----

export interface LegacyData {
    items?: Item[];
    quests?: Quest[];
    recipes?: Recipe[];
    players?: Player[];
    loot?: LootEntry[];
    map?: GameMap;
    /** `piplontra:arma-selecionada-usuario` — playerId → itemId. */
    arma?: Record<string, string>;
    /** `piplontra:roupa-selecionada-usuario` — playerId → { slot: itemId }. */
    roupa?: Record<string, Partial<Record<ApparelSlot, string>>>;
}

export function importLegacy(s: State, data: LegacyData): void {
    if (Array.isArray(data.items)) s.items = data.items;
    if (Array.isArray(data.quests)) s.quests = data.quests.map(normalizeQuest);
    if (Array.isArray(data.recipes)) s.recipes = data.recipes;
    if (Array.isArray(data.loot)) s.loot = data.loot;
    if (data.map) s.map = normalizeMap(data.map);
    if (Array.isArray(data.players)) {
        const imported = data.players.map(p => normalizePlayer({
            ...p,
            userId: null,
            equippedWeaponId: data.arma?.[p.id] ?? null,
            equippedApparel: data.roupa?.[p.id] ?? {},
        }));
        s.players = [...s.players.filter(p => p.userId), ...imported];
    }
}
