import { Overwatch, PendingRoll, PlanStep } from "@shared/models/combat";

/**
 * Turno de combate (espelho do servidor). Sem ninguém na vez (`playerId` e
 * `enemyId` null) = exploração. Na vez de um inimigo, o Mestre joga por ele.
 */
export interface Turn {
    playerId: string | null;
    /** Id do objeto inimigo no mapa, na vez dele. */
    enemyId: string | null;
    /** Rodada atual — sobe quando o "próximo turno" volta pro primeiro da ordem. */
    round: number;
    /** AP do inimigo da vez — players usam o próprio `Player.ap`. */
    ap: number;
    /** Plano em montagem — todo mundo vê (setas no mapa). */
    plan: PlanStep[];
    /** Passos que faltam (execução pausada num D20). */
    queue: PlanStep[];
    pending: PendingRoll | null;
    overwatch: Overwatch[];
}

export function createTurn(): Turn {
    return { playerId: null, enemyId: null, round: 1, ap: 0, plan: [], queue: [], pending: null, overwatch: [] };
}
