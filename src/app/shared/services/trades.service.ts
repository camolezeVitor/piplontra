import { Injectable, computed, inject } from "@angular/core";
import { Trade, TradeSide } from "@shared/models/trade";
import { RealtimeService } from "@shared/services/realtime.service";

/**
 * Trocas entre jogadores — espelho do servidor. Propor guarda uma proposta
 * pendente; o destinatário aceita (o servidor revalida e troca tudo de uma
 * vez) ou qualquer lado recusa/cancela. Não depende do turno.
 */
@Injectable({ providedIn: 'root' })
export class TradesService {
    private readonly rt = inject(RealtimeService);

    readonly trades = this.rt.trades.asReadonly();

    private readonly isMaster = computed(() => this.rt.me()?.isMaster ?? false);
    private readonly myPlayerId = computed(() => {
        const userId = this.rt.me()?.id;
        return userId ? this.rt.players().find(p => p.userId === userId)?.id ?? null : null;
    });

    /** O Mestre vê todas; o jogador, só as que envolvem o personagem dele. */
    readonly visible = computed(() => {
        if (this.isMaster()) return this.trades();
        const me = this.myPlayerId();
        return me ? this.trades().filter(t => t.fromPlayerId === me || t.toPlayerId === me) : [];
    });

    /** Propostas esperando a resposta do jogador logado (o badge do botão). */
    readonly incoming = computed(() => {
        const me = this.myPlayerId();
        return me ? this.trades().filter(t => t.toPlayerId === me) : [];
    });

    /** Pode aceitar: é o destinatário (ou o Mestre). */
    canAccept(trade: Trade): boolean {
        return this.isMaster() || trade.toPlayerId === this.myPlayerId();
    }

    propose(fromPlayerId: string, toPlayerId: string, offer: TradeSide, request: TradeSide): Promise<{ id: string }> {
        return this.rt.command('trades:propose', { trade: { fromPlayerId, toPlayerId, offer, request } });
    }

    accept(tradeId: string): void {
        this.rt.send('trades:accept', { tradeId });
    }

    /** Recusar (destinatário) ou cancelar (quem propôs). */
    reject(tradeId: string): void {
        this.rt.send('trades:reject', { tradeId });
    }
}
