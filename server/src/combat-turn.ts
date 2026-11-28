/**
 * Turno de combate planejado: o ator monta um plano (andar, atacar, mirar,
 * trocar arma, usar item) que todo mundo vê; ao EXECUTAR o servidor roda os
 * passos em ordem, pausando em cada ataque até quem ataca digitar o D20 (dado
 * físico). Mesma regra de ouro do `rules.ts`: valida tudo antes de mutar.
 */
import { randomUUID } from 'crypto';
import { adjacent, inWeaponRange, isMelee, planCost, requiredFor, resolveAttack } from './combat';
import {
    BODY_PARTS, BodyPart, CombatConfig, CombatEvent, ENEMY_DEFAULT_ATTACK, GridPoint, MapObject, PlanStep, Special, State, User, WeaponType,
    createDefaultSpecial,
} from './models';
import * as rules from './rules';

// ---- quem joga ----

/** O ator da vez, se o usuário controla ele: dono do player, ou o Mestre (que também joga pelos inimigos). */
function assertActorControl(s: State, user: User): rules.Actor {
    const actor = rules.currentActor(s);
    if (!actor) throw new Error('SEM TURNO ATIVO.');
    if (user.isMaster) return actor;
    if (actor.kind === 'enemy' || rules.findPlayer(s, actor.id).userId !== user.id) throw new Error('NÃO É O SEU TURNO.');
    return actor;
}

const findObject = (s: State, id: string) => s.map.objects.find(o => o.id === id);
const isCombatant = (o: MapObject) => o.type === 'player' || o.type === 'enemy';
const isOpponent = (a: MapObject, b: MapObject) =>
    (a.type === 'player' && b.type === 'enemy') || (a.type === 'enemy' && b.type === 'player');
const round1 = (n: number) => Math.round(n * 10) / 10;

interface Profile {
    label: string;
    special: Special;
    weaponLabel: string;
    damage: number;
    range: number;
    type: WeaponType;
    /** Player com arma equipada: gasta munição ao atacar. */
    playerWithWeapon?: string;
    userId: string | null;
}

/** Arma/atributos de quem ataca. `weaponId` sobrescreve a arma equipada (troca planejada antes do ataque). */
function profileOf(s: State, token: MapObject, weaponId?: string | null): Profile {
    if (token.type === 'player' && token.playerId) {
        const p = rules.findPlayer(s, token.playerId);
        const id = weaponId === undefined ? p.equippedWeaponId : weaponId;
        const item = id ? s.items.find(i => i.id === id && i.category === 'weapon') : undefined;
        if (!item) {
            return { label: p.label, special: p.special, weaponLabel: 'DESARMADO', damage: p.special.strength, range: 1, type: 'unarmed', userId: p.userId };
        }
        return {
            label: p.label, special: p.special, weaponLabel: item.label, damage: item.damage ?? 0, range: item.range ?? 1,
            type: item.weaponType ?? 'pistol', playerWithWeapon: p.id, userId: p.userId,
        };
    }
    return {
        label: token.label || 'INIMIGO', special: createDefaultSpecial(), weaponLabel: 'ATAQUE',
        damage: token.attackDamage ?? ENEMY_DEFAULT_ATTACK.damage, range: token.attackRange ?? ENEMY_DEFAULT_ATTACK.range,
        type: token.attackType ?? ENEMY_DEFAULT_ATTACK.type, userId: null,
    };
}

const labelOf = (s: State, o: MapObject) =>
    o.type === 'player' && o.playerId ? s.players.find(p => p.id === o.playerId)?.label ?? o.label : o.label || 'INIMIGO';

// ---- plano ----

const int = (n: unknown) => Math.round(Number(n));

function point(raw: unknown): GridPoint {
    const p = raw as Partial<GridPoint> | null;
    const x = int(p?.x), y = int(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('POSIÇÃO INVÁLIDA.');
    return { x, y };
}

/** Confere o plano inteiro simulando a posição e a arma passo a passo; devolve uma cópia limpa. */
export function validatePlan(s: State, actor: rules.Actor, raw: unknown): PlanStep[] {
    if (!Array.isArray(raw)) throw new Error('PLANO INVÁLIDO.');
    const token = findObject(s, actor.tokenId);
    if (!token) throw new Error('SEU TOKEN NÃO ESTÁ NO MAPA.');
    const occupied = (p: GridPoint) => s.map.objects.some(o => o.id !== token.id && isCombatant(o) && o.x === p.x && o.y === p.y);
    let pos: GridPoint = { x: token.x, y: token.y };
    let weaponId: string | null | undefined;
    const plan: PlanStep[] = [];

    for (const step of raw as PlanStep[]) {
        switch (step?.kind) {
            case 'move': {
                const path = (Array.isArray(step.path) ? step.path : []).map(point);
                if (!path.length) throw new Error('CAMINHO VAZIO.');
                for (const cell of path) {
                    if (!adjacent(pos, cell)) throw new Error('O CAMINHO TEM QUE SER QUADRADO A QUADRADO.');
                    if (occupied(cell)) throw new Error('QUADRADO OCUPADO.');
                    pos = cell;
                }
                plan.push({ kind: 'move', path });
                break;
            }
            case 'attack': {
                const target = findObject(s, String(step.targetId));
                if (!target || !isOpponent(token, target)) throw new Error('ALVO INVÁLIDO.');
                const bodyPart: BodyPart = BODY_PARTS.some(b => b.value === step.bodyPart) ? step.bodyPart : 'body';
                const prof = profileOf(s, token, weaponId);
                if (!inWeaponRange(prof.type, prof.range, pos, target)) throw new Error('ALVO FORA DO ALCANCE.');
                plan.push({ kind: 'attack', targetId: target.id, bodyPart });
                break;
            }
            case 'aim': {
                const cell = point(step);
                const prof = profileOf(s, token, weaponId);
                if (!inWeaponRange(prof.type, prof.range, pos, cell)) throw new Error('MIRA FORA DO ALCANCE.');
                plan.push({ kind: 'aim', ...cell });
                break;
            }
            case 'equip': {
                if (actor.kind !== 'player') throw new Error('INIMIGO NÃO TROCA DE ARMA.');
                const id = step.itemId ? String(step.itemId) : null;
                const p = rules.findPlayer(s, actor.id);
                if (id && !(s.items.some(i => i.id === id && i.category === 'weapon') && p.inventory.some(e => e.itemId === id && e.quantity > 0))) {
                    throw new Error('ARMA INVÁLIDA.');
                }
                weaponId = id;
                plan.push({ kind: 'equip', itemId: id });
                break;
            }
            case 'aid': {
                if (actor.kind !== 'player') throw new Error('INIMIGO NÃO USA ITEM.');
                const id = String(step.itemId);
                const p = rules.findPlayer(s, actor.id);
                if (!s.items.some(i => i.id === id && i.category === 'aid') || !p.inventory.some(e => e.itemId === id && e.quantity > 0)) {
                    throw new Error('ITEM INVÁLIDO.');
                }
                plan.push({ kind: 'aid', itemId: id });
                break;
            }
            default:
                throw new Error('PASSO INVÁLIDO.');
        }
    }
    if (planCost(plan, s.combat) > apOf(s, actor)) throw new Error('AP INSUFICIENTE.');
    return plan;
}

/** AP disponível: o do personagem (fonte única — o Mestre pode ajustar no meio do turno); inimigo usa o do turno. */
export function apOf(s: State, actor: rules.Actor): number {
    return actor.kind === 'player' ? rules.findPlayer(s, actor.id).ap : s.turn.ap;
}

const executing = (s: State) => !!(s.turn.queue.length || s.turn.pending);

export function setPlan(s: State, user: User, plan: unknown): void {
    if (executing(s)) throw new Error('TURNO EM EXECUÇÃO.');
    const actor = assertActorControl(s, user);
    s.turn.plan = validatePlan(s, actor, plan);
}

/** Roda o plano e passa a vez (plano vazio = só passa). Retorna os eventos pro dialog. */
export function execute(s: State, user: User): CombatEvent[] {
    if (executing(s)) throw new Error('TURNO EM EXECUÇÃO.');
    const actor = assertActorControl(s, user);
    const plan = validatePlan(s, actor, s.turn.plan);
    const cost = planCost(plan, s.combat);
    if (actor.kind === 'player') {
        const p = rules.findPlayer(s, actor.id);
        p.ap = Math.max(0, p.ap - cost);
    } else {
        s.turn.ap = Math.max(0, s.turn.ap - cost);
    }
    s.turn.plan = [];
    s.turn.queue = plan;
    const events: CombatEvent[] = [];
    run(s, events);
    return events;
}

/** Quem rola (dono do player atacante, ou o Mestre) digita o D20; o servidor resolve e continua o plano. */
export function roll(s: State, user: User, d20: number): CombatEvent[] {
    const pending = s.turn.pending;
    if (!pending) throw new Error('NENHUM ATAQUE ESPERANDO O DADO.');
    if (!user.isMaster && user.id !== pending.rollerUserId) throw new Error('NÃO É VOCÊ QUEM ROLA.');
    const events: CombatEvent[] = [];
    const attacker = findObject(s, pending.attackerTokenId);
    const target = findObject(s, pending.targetTokenId);
    if (!attacker || !target) {
        events.push({ kind: 'info', text: 'O ALVO SAIU DO MAPA.' });
    } else {
        const prof = profileOf(s, attacker);
        const result = resolveAttack({ action: pending.action, d20, special: prof.special, bodyPart: pending.bodyPart, baseDamage: pending.baseDamage });
        const killed = result.outcome === 'hit' ? applyDamage(s, target, result.damage) : false;
        events.push({
            kind: 'attack', attackerLabel: pending.attackerLabel, targetLabel: pending.targetLabel, weaponLabel: pending.weaponLabel,
            bodyPart: pending.action === 'shoot' ? pending.bodyPart : undefined, d20: result.d20, modifiers: result.modifiers,
            result: result.result, required: result.required, outcome: result.outcome, critical: result.critical,
            multiplier: result.multiplier, damage: result.damage, effects: result.effects, killed,
        });
    }
    s.turn.pending = null;
    run(s, events);
    return events;
}

/** Mestre ajusta custos de AP, multiplicador da mira e AP padrão dos inimigos. */
export function setConfig(s: State, changes: Partial<CombatConfig>): void {
    const next = rules.normalizeCombat({ ...s.combat, ...changes, costs: { ...s.combat.costs, ...(changes?.costs ?? {}) } });
    for (const value of [...Object.values(next.costs), next.aimMultiplier, next.enemyAp]) {
        if (!Number.isFinite(Number(value)) || Number(value) < 0) throw new Error('VALOR INVÁLIDO.');
    }
    s.combat = next;
}

// ---- execução ----

/** Aplica dano no token; true se ele morreu (inimigo sai do mapa e larga o loot). */
function applyDamage(s: State, target: MapObject, amount: number): boolean {
    if (target.type === 'enemy') {
        rules.damageEnemy(s, target.id, amount);
        return !findObject(s, target.id);
    }
    if (target.playerId) rules.damage(s, target.playerId, amount);
    return false;
}

/** Gasta 1 munição se for player armado; false = sem munição. */
function spendAmmo(s: State, prof: Profile): boolean {
    return !prof.playerWithWeapon || rules.useWeapon(s, prof.playerWithWeapon) === 'fired';
}

/** `mover` acabou de entrar numa célula: dispara a mira (overwatch) de oponentes nela — acerto automático com multiplicador. */
function triggerOverwatch(s: State, mover: MapObject, events: CombatEvent[]): void {
    for (const ow of s.turn.overwatch.filter(o => o.x === mover.x && o.y === mover.y)) {
        const watcher = findObject(s, ow.tokenId);
        if (!watcher || !isOpponent(watcher, mover)) continue;
        s.turn.overwatch = s.turn.overwatch.filter(o => o.id !== ow.id);
        const prof = profileOf(s, watcher);
        if (!spendAmmo(s, prof)) {
            events.push({ kind: 'info', text: `${prof.label} MIROU, MAS ESTÁ SEM MUNIÇÃO.` });
            continue;
        }
        const damage = round1(prof.damage * s.combat.aimMultiplier);
        const targetLabel = labelOf(s, mover);
        const killed = applyDamage(s, mover, damage);
        events.push({
            kind: 'overwatch', attackerLabel: prof.label, targetLabel, weaponLabel: prof.weaponLabel,
            outcome: 'hit', multiplier: s.combat.aimMultiplier, damage, killed,
        });
        if (killed) return;
    }
}

function finishTurn(s: State): void {
    try {
        rules.nextTurn(s);
    } catch {
        rules.endTurns(s); // ninguém mais no tabuleiro
    }
}

/** Executa a fila até acabar (passa a vez) ou parar num ataque esperando o D20. */
function run(s: State, events: CombatEvent[]): void {
    while (!s.turn.pending && s.turn.queue.length) {
        const actor = rules.currentActor(s);
        const token = actor ? findObject(s, actor.tokenId) : undefined;
        if (!actor || !token) {
            s.turn.queue = [];
            break;
        }
        const step = s.turn.queue.shift()!;
        switch (step.kind) {
            case 'move':
                for (const cell of step.path) {
                    token.x = cell.x;
                    token.y = cell.y;
                    triggerOverwatch(s, token, events);
                    if (!findObject(s, token.id)) {
                        events.push({ kind: 'info', text: `${actor.label} CAIU NO CAMINHO.` });
                        s.turn.queue = [];
                        break;
                    }
                }
                break;
            case 'equip':
                rules.equipWeapon(s, actor.id, step.itemId);
                break;
            case 'aid':
                try {
                    rules.useAid(s, actor.id, step.itemId);
                } catch (e) {
                    events.push({ kind: 'info', text: `${actor.label}: ${(e as Error).message}` });
                }
                break;
            case 'aim':
                s.turn.overwatch.push({ id: randomUUID(), tokenId: token.id, x: step.x, y: step.y });
                break;
            case 'attack': {
                const target = findObject(s, step.targetId);
                if (!target) {
                    events.push({ kind: 'info', text: `${actor.label}: O ALVO JÁ NÃO ESTÁ LÁ.` });
                    break;
                }
                const prof = profileOf(s, token);
                if (!inWeaponRange(prof.type, prof.range, token, target)) {
                    events.push({ kind: 'info', text: `${actor.label}: ${labelOf(s, target)} SAIU DO ALCANCE.` });
                    break;
                }
                if (!spendAmmo(s, prof)) {
                    events.push({ kind: 'info', text: `${actor.label}: SEM MUNIÇÃO.` });
                    break;
                }
                const action = isMelee(prof.type) ? 'hit' : 'shoot';
                s.turn.pending = {
                    id: randomUUID(), attackerTokenId: token.id, targetTokenId: target.id,
                    attackerLabel: prof.label, targetLabel: labelOf(s, target), bodyPart: step.bodyPart, action,
                    rollerUserId: prof.userId, weaponLabel: prof.weaponLabel, baseDamage: prof.damage,
                    required: requiredFor(action, prof.special, step.bodyPart),
                };
                break;
            }
        }
    }
    if (!s.turn.pending && !s.turn.queue.length) finishTurn(s);
}
