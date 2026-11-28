/**
 * Combate por turno planejado — espelho de `server/src/models.ts` (manter em sincronia).
 * O servidor valida e executa; aqui só ficam os tipos e as regras de UI
 * (custo do plano) pra mostrar AP e setas antes de mandar.
 */
import { BodyPart } from "@shared/models/combat-calculator";

export interface GridPoint {
    x: number;
    y: number;
}

export type PlanStep =
    | { kind: 'move'; path: GridPoint[] }
    | { kind: 'attack'; targetId: string; bodyPart: BodyPart }
    | { kind: 'aim'; x: number; y: number }
    | { kind: 'equip'; itemId: string | null }
    | { kind: 'aid'; itemId: string };

export type PlanStepKind = PlanStep['kind'];

export const PLAN_STEP_LABELS: Record<PlanStepKind, string> = {
    move: 'ANDAR',
    attack: 'ATACAR',
    aim: 'MIRAR',
    equip: 'TROCAR ARMA',
    aid: 'USAR ITEM',
};

export interface Overwatch {
    id: string;
    tokenId: string;
    x: number;
    y: number;
}

export interface PendingRoll {
    id: string;
    attackerTokenId: string;
    targetTokenId: string;
    attackerLabel: string;
    targetLabel: string;
    bodyPart: BodyPart;
    action: 'shoot' | 'hit';
    /** Quem digita o D20: dono do player atacante; null = o Mestre. */
    rollerUserId: string | null;
    weaponLabel: string;
    baseDamage: number;
    required: number;
}

export interface CombatConfig {
    costs: Record<PlanStepKind, number>;
    aimMultiplier: number;
    enemyAp: number;
}

export function createCombatConfig(): CombatConfig {
    return { costs: { move: 10, attack: 50, aim: 40, equip: 20, aid: 30 }, aimMultiplier: 1.5, enemyAp: 100 };
}

export const ENEMY_DEFAULT_ATTACK = { damage: 10, range: 1, type: 'melee' as const };

/** Resultado de ataque (`fx:combat`) pro dialog. */
export interface CombatEvent {
    kind: 'attack' | 'overwatch' | 'info';
    attackerLabel?: string;
    targetLabel?: string;
    weaponLabel?: string;
    bodyPart?: BodyPart;
    d20?: number;
    modifiers?: { label: string; value: number }[];
    result?: number;
    required?: number;
    outcome?: 'hit' | 'miss';
    critical?: 'success' | 'failure' | null;
    multiplier?: number;
    damage?: number;
    effects?: string[];
    killed?: boolean;
    text?: string;
}

export function planCost(plan: PlanStep[], config: CombatConfig): number {
    return plan.reduce((sum, step) => sum + config.costs[step.kind] * (step.kind === 'move' ? step.path.length : 1), 0);
}
