import { Injectable, computed, inject } from "@angular/core";
import { MapObject } from "@shared/models/game-map";
import { Player } from "@shared/models/player";
import { RealtimeService } from "@shared/services/realtime.service";

/** Quem está na vez: um player (pelo token dele) ou um inimigo do mapa (o Mestre joga por ele). */
export interface TurnActor {
    kind: 'player' | 'enemy';
    id: string;
    label: string;
    color: string;
    /** Objeto do mapa que anda/ataca — null se o player não tem token no mapa. */
    token: MapObject | null;
    player: Player | null;
}

/**
 * Turnos de combate. Sem turno (exploração) todo jogador age no próprio
 * personagem; com turno, só o ator da vez — e no combate o movimento é
 * planejado (ver `CombatService`), não arrastado. O Mestre age sempre.
 * Quem garante de verdade é o servidor — aqui é só pra UI.
 */
@Injectable({ providedIn: 'root' })
export class TurnService {
    private readonly rt = inject(RealtimeService);

    readonly turn = this.rt.turn.asReadonly();
    readonly active = computed(() => this.turn().playerId !== null || this.turn().enemyId !== null);
    readonly activePlayer = computed(() => this.rt.players().find(p => p.id === this.turn().playerId) ?? null);

    readonly actor = computed<TurnActor | null>(() => {
        const turn = this.turn();
        const objects = this.rt.map().objects;
        const player = this.activePlayer();
        if (player) {
            const token = objects.find(o => o.type === 'player' && o.playerId === player.id) ?? null;
            return { kind: 'player', id: player.id, label: player.label, color: player.color, token, player };
        }
        const enemy = turn.enemyId ? objects.find(o => o.id === turn.enemyId) : undefined;
        if (enemy) return { kind: 'enemy', id: enemy.id, label: enemy.label || 'INIMIGO', color: '#ef4444', token: enemy, player: null };
        return null;
    });

    /** Roda de turnos (mesma regra do servidor): jogadores ativos com token no mapa, depois os inimigos visíveis. */
    readonly order = computed(() => {
        const objects = this.rt.map().objects;
        const onBoard = new Set(objects.filter(o => o.type === 'player' && o.playerId).map(o => o.playerId));
        const players = this.rt.players().filter(p => !p.inactive && onBoard.has(p.id)).map(p => ({ kind: 'player' as const, id: p.id, label: p.label }));
        const enemies = objects.filter(o => o.type === 'enemy' && !o.hidden).map(o => ({ kind: 'enemy' as const, id: o.id, label: o.label || 'INIMIGO' }));
        return [...players, ...enemies];
    });

    private readonly isMaster = computed(() => this.rt.me()?.isMaster ?? false);

    /** O personagem no turno é o do usuário logado. */
    readonly isMyTurn = computed(() => {
        const userId = this.rt.me()?.id;
        return !!userId && this.activePlayer()?.userId === userId;
    });

    /** Usuário logado joga o ator da vez: dono do player, ou o Mestre (inclusive pelos inimigos). */
    readonly controlsActor = computed(() => !!this.actor() && (this.isMaster() || this.isMyTurn()));

    /** Execução em andamento (pausada num D20) — o plano não muda mais. */
    readonly executing = computed(() => this.turn().queue.length > 0 || !!this.turn().pending);

    /** Pode agir neste personagem agora (inventário, STAT...)? */
    canAct(player: Player | null | undefined): boolean {
        if (!player) return false;
        if (this.isMaster()) return true;
        if (!player.userId || player.userId !== this.rt.me()?.id) return false;
        return !this.active() || this.turn().playerId === player.id;
    }

    /** Pode apertar "passar turno": o Mestre sempre que há turno; o jogador, só no dele. */
    canPass(): boolean {
        return this.active() && (this.isMaster() || this.isMyTurn());
    }

    setTurn(playerId: string): void {
        this.rt.send('turn:set', { playerId });
    }

    setEnemyTurn(enemyId: string): void {
        this.rt.send('turn:setEnemy', { enemyId });
    }

    next(): void {
        this.rt.send('turn:next', {});
    }

    end(): void {
        this.rt.send('turn:end', {});
    }
}
