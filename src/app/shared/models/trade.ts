import { PlayerInventoryEntry } from "@shared/models/player";

/** Um lado da troca: itens (do inventário de quem dá) + tampas. */
export interface TradeSide {
    items: PlayerInventoryEntry[];
    coins: number;
}

/**
 * Proposta de troca entre dois jogadores (espelho do servidor), pendente até o
 * destinatário aceitar — o servidor revalida e troca tudo de uma vez — ou
 * alguém recusar/cancelar.
 */
export interface Trade {
    id: string;
    fromPlayerId: string;
    toPlayerId: string;
    /** O que `fromPlayerId` dá. */
    offer: TradeSide;
    /** O que `fromPlayerId` pede de `toPlayerId`. */
    request: TradeSide;
    createdAt: number;
}
