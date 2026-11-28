/**
 * Motor de combate — funções PURAS (sem estado): alcance das armas e
 * resolução do D20. Portado de `src/app/features/map/weapon-patterns.ts` e
 * `src/app/shared/services/combat-calculator.service.ts` (manter em sincronia).
 *
 * Os hooks de perk (`PerkHooks`) ficam prontos pros cards de perk (fase 2):
 * cada um ajusta uma etapa sem o motor precisar conhecer o perk.
 */
import { BodyPart, CombatConfig, GridPoint, PlanStep, Special, WeaponType } from './models';

// ---- alcance ----

type PatternRule = (dx: number, dy: number, range: number) => boolean;

const PATTERNS: Record<WeaponType, PatternRule> = {
    pistol: (dx, dy, r) => Math.abs(dx) + Math.abs(dy) <= r,
    rifle: (dx, dy) => dx === 0 || dy === 0,
    shotgun: (dx, dy, r) => Math.max(Math.abs(dx), Math.abs(dy)) <= r,
    smg: (dx, dy) => Math.abs(dx) <= 1 || Math.abs(dy) <= 1,
    heavy: (dx, dy, r) => {
        const adx = Math.abs(dx), ady = Math.abs(dy);
        return Math.max(adx, ady) <= r && !(adx === r && ady === r);
    },
    energy: (dx, dy) => dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy),
    explosive: (dx, dy, r) => Math.max(Math.abs(dx), Math.abs(dy)) <= r,
    melee: (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy)) === 1,
    unarmed: (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy)) === 1,
    throwable: (dx, dy, r) => Math.abs(dx) + Math.abs(dy) <= r,
};

/** O alvo está dentro do padrão da arma (mesma forma pintada no mapa), a partir de `from`? */
export function inWeaponRange(type: WeaponType | undefined, range: number | undefined, from: GridPoint, to: GridPoint): boolean {
    const r = Math.max(1, Math.round(range ?? 1));
    const dx = to.x - from.x, dy = to.y - from.y;
    if (dx === 0 && dy === 0) return false;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > r) return false;
    return (PATTERNS[type ?? 'pistol'] ?? PATTERNS.pistol)(dx, dy, r);
}

export const isMelee = (type: WeaponType | undefined) => type === 'melee' || type === 'unarmed';

/** Duas células vizinhas (8 direções). */
export const adjacent = (a: GridPoint, b: GridPoint) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1;

/** AP total de um plano. */
export function planCost(plan: PlanStep[], config: CombatConfig): number {
    return plan.reduce((sum, step) => sum + config.costs[step.kind] * (step.kind === 'move' ? step.path.length : 1), 0);
}

// ---- D20 ----

const NATURAL_CRITICAL = 20;
const NATURAL_FUMBLE = 1;
const CRITICAL_MULTIPLIER = 2;
const SPECIAL_BASELINE = 5;
const MELEE_DIFFICULTY = 10;

export const BODY_PART_DIFFICULTY: Record<BodyPart, number> = { head: 16, body: 10, leg: 13, arm: 13 };
const BODY_PART_MULTIPLIER: Record<BodyPart, number> = { head: 1.2, body: 1, leg: 0.8, arm: 0.8 };
const BODY_PART_EFFECT: Partial<Record<BodyPart, string>> = { leg: '-1 Movimento', arm: '-1 Ação' };

export interface AttackContext {
    action: 'shoot' | 'hit';
    special: Special;
    bodyPart: BodyPart;
    d20: number;
}

/** Pontos de extensão dos perks (cards da fase 2). Hook que não se aplica devolve o valor recebido. */
export interface PerkHooks {
    modifyDifficulty?(value: number, ctx: AttackContext): number;
    modifyRollModifier?(value: number, ctx: AttackContext): number;
    modifyMultiplier?(value: number, ctx: AttackContext): number;
    modifyDamage?(value: number, ctx: AttackContext): number;
}

export interface AttackInput {
    action: 'shoot' | 'hit';
    d20: number;
    special: Special;
    bodyPart: BodyPart;
    baseDamage: number;
    modifiers?: { label: string; value: number }[];
    perks?: PerkHooks[];
}

export interface AttackResult {
    outcome: 'hit' | 'miss';
    critical: 'success' | 'failure' | null;
    d20: number;
    modifiers: { label: string; value: number }[];
    result: number;
    required: number;
    multiplier: number;
    damage: number;
    effects: string[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const pipe = (hooks: PerkHooks[], key: keyof PerkHooks, value: number, ctx: AttackContext) =>
    hooks.reduce((v, h) => h[key]?.(v, ctx) ?? v, value);

/** O "necessário": dificuldade base (parte do corpo / corpo a corpo) menos o bônus do SPECIAL relevante. */
export function requiredFor(action: 'shoot' | 'hit', special: Special, bodyPart: BodyPart, perks: PerkHooks[] = []): number {
    const ctx: AttackContext = { action, special, bodyPart, d20: 0 };
    const base = action === 'shoot' ? BODY_PART_DIFFICULTY[bodyPart] : MELEE_DIFFICULTY;
    const stat = action === 'shoot' ? special.perception : special.strength;
    return Math.max(1, pipe(perks, 'modifyDifficulty', base, ctx) - (stat - SPECIAL_BASELINE));
}

/** Mesma regra da calculadora: 20 natural acerta e dobra, 1 natural erra; senão D20 + modificadores ≥ necessário. */
export function resolveAttack(input: AttackInput): AttackResult {
    const d20 = Math.round(Number(input.d20));
    if (!Number.isInteger(d20) || d20 < 1 || d20 > 20) throw new Error('D20 DEVE SER UM NÚMERO INTEIRO ENTRE 1 E 20.');
    const perks = input.perks ?? [];
    const ctx: AttackContext = { action: input.action, special: input.special, bodyPart: input.bodyPart, d20 };
    const modifiers = input.modifiers ?? [];
    const modifiersTotal = pipe(perks, 'modifyRollModifier', modifiers.reduce((sum, m) => sum + m.value, 0), ctx);
    const required = requiredFor(input.action, input.special, input.bodyPart, perks);
    const result = d20 + modifiersTotal;
    const critical: AttackResult['critical'] = d20 === NATURAL_CRITICAL ? 'success' : d20 === NATURAL_FUMBLE ? 'failure' : null;
    const hit = critical !== 'failure' && (critical === 'success' || result >= required);
    const base = { critical, d20, modifiers, result, required };
    if (!hit) return { ...base, outcome: 'miss', multiplier: 0, damage: 0, effects: [] };

    const regionMultiplier = input.action === 'shoot' ? BODY_PART_MULTIPLIER[input.bodyPart] : 1;
    const multiplier = pipe(perks, 'modifyMultiplier', critical === 'success' ? CRITICAL_MULTIPLIER : regionMultiplier, ctx);
    const damage = round1(pipe(perks, 'modifyDamage', round1(input.baseDamage * multiplier), ctx));
    const effect = input.action === 'shoot' ? BODY_PART_EFFECT[input.bodyPart] : undefined;
    return { ...base, outcome: 'hit', multiplier, damage, effects: effect ? [effect] : [] };
}
