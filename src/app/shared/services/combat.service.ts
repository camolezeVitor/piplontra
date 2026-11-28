import { Injectable, computed, inject, signal } from "@angular/core";
import { weaponPatternCells } from "../../features/map/weapon-patterns";
import { CombatEvent, ENEMY_DEFAULT_ATTACK, GridPoint, PlanStep, planCost } from "@shared/models/combat";
import { BodyPart } from "@shared/models/combat-calculator";
import { MapObject } from "@shared/models/game-map";
import { WeaponType } from "@shared/models/item";
import { ItemsService } from "@shared/services/items.service";
import { RealtimeService } from "@shared/services/realtime.service";
import { TurnService } from "@shared/services/turn.service";

export type PlanMode = 'move' | 'attack' | 'aim';

export interface WeaponProfile {
    label: string;
    type: WeaponType;
    range: number;
    damage: number;
}

const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

/** Caminho quadrado a quadrado (8 direções, estilo rei do xadrez) de `from` até `to`, sem incluir `from`. */
export function kingPath(from: GridPoint, to: GridPoint): GridPoint[] {
    const path: GridPoint[] = [];
    let { x, y } = from;
    while (x !== to.x || y !== to.y) {
        x += sign(to.x - x);
        y += sign(to.y - y);
        path.push({ x, y });
    }
    return path;
}

/**
 * Planejamento do turno de combate. O plano mora no servidor (`turn.plan`,
 * todo mundo vê as setas); aqui fica o que é local de quem planeja (modo de
 * clique, parte do corpo) e a simulação de onde o ator termina e com qual
 * arma — pra mostrar alcance e custo antes de mandar. O servidor revalida tudo.
 */
@Injectable({ providedIn: 'root' })
export class CombatService {
    private readonly rt = inject(RealtimeService);
    private readonly turnService = inject(TurnService);
    private readonly items = inject(ItemsService);

    readonly config = this.rt.combat.asReadonly();
    readonly plan = computed(() => this.turnService.turn().plan);
    /** AP disponível: o do personagem da vez (fonte única, igual ao servidor); inimigo usa o do turno. */
    readonly budget = computed(() => {
        const actor = this.turnService.actor();
        return actor?.player ? actor.player.ap : this.turnService.turn().ap;
    });
    readonly cost = computed(() => planCost(this.plan(), this.config()));
    readonly remaining = computed(() => this.budget() - this.cost());

    /** Modo de clique no mapa (local de quem planeja). */
    readonly mode = signal<PlanMode | null>(null);
    readonly bodyPart = signal<BodyPart>('body');

    /** Pode planejar agora: joga o ator da vez e a execução não começou. */
    readonly canPlan = computed(() => this.turnService.controlsActor() && !this.turnService.executing() && !!this.turnService.actor()?.token);
    /** Cliques no mapa viram passos do plano (em vez de pan/seleção). */
    readonly planning = computed(() => this.canPlan() && this.mode() !== null);

    /** Resultados de ataque recebidos (`fx:combat`) — o dialog mostra e limpa. */
    readonly results = signal<CombatEvent[]>([]);

    constructor() {
        this.rt.on<CombatEvent>('fx:combat', event => this.results.update(list => [...list, event]));
    }

    /** Onde o ator está ao fim de cada passo, e com qual arma (a troca planejada vale pros passos seguintes). */
    readonly simulation = computed(() => {
        const token = this.turnService.actor()?.token;
        if (!token) return null;
        let pos: GridPoint = { x: token.x, y: token.y };
        let weaponId: string | null | undefined;
        const positions: GridPoint[] = [];
        for (const step of this.plan()) {
            if (step.kind === 'move' && step.path.length) pos = step.path[step.path.length - 1];
            if (step.kind === 'equip') weaponId = step.itemId;
            positions.push(pos);
        }
        return { start: { x: token.x, y: token.y }, end: pos, positions, weaponId };
    });

    /** Arma de quem está na vez, já considerando a troca planejada. */
    readonly weapon = computed<WeaponProfile | null>(() => {
        const actor = this.turnService.actor();
        const sim = this.simulation();
        if (!actor?.token || !sim) return null;
        return this.profileOf(actor.token, sim.weaponId);
    });

    /** Células no alcance a partir de onde o ator termina o plano (pra pintar quando ATACAR/MIRAR). */
    readonly rangeCells = computed<GridPoint[]>(() => {
        const sim = this.simulation();
        const weapon = this.weapon();
        if (!sim || !weapon) return [];
        return weaponPatternCells(weapon.type, weapon.range).map(c => ({ x: sim.end.x + c.dx, y: sim.end.y + c.dy }));
    });

    profileOf(token: MapObject, weaponOverride?: string | null): WeaponProfile {
        if (token.type === 'player' && token.playerId) {
            const player = this.rt.players().find(p => p.id === token.playerId);
            const id = weaponOverride === undefined ? player?.equippedWeaponId : weaponOverride;
            const item = id ? this.items.find(id) : undefined;
            if (!item || item.category !== 'weapon') {
                return { label: 'DESARMADO', type: 'unarmed', range: 1, damage: player?.special.strength ?? 5 };
            }
            return { label: item.label, type: item.weaponType ?? 'pistol', range: item.range ?? 1, damage: item.damage ?? 0 };
        }
        return {
            label: 'ATAQUE',
            type: token.attackType ?? ENEMY_DEFAULT_ATTACK.type,
            range: token.attackRange ?? ENEMY_DEFAULT_ATTACK.range,
            damage: token.attackDamage ?? ENEMY_DEFAULT_ATTACK.damage,
        };
    }

    setMode(mode: PlanMode | null): void {
        this.mode.set(this.mode() === mode ? null : mode);
    }

    /** Clique numa célula do mapa no modo atual. */
    onTap(cell: GridPoint): void {
        if (!this.planning()) return;
        const sim = this.simulation();
        const actor = this.turnService.actor();
        if (!sim || !actor?.token) return;

        switch (this.mode()) {
            case 'move': {
                const path = kingPath(sim.end, cell);
                if (!path.length) return;
                const plan = [...this.plan()];
                const last = plan[plan.length - 1];
                if (last?.kind === 'move') plan[plan.length - 1] = { kind: 'move', path: [...last.path, ...path] };
                else plan.push({ kind: 'move', path });
                this.send(plan);
                return;
            }
            case 'attack': {
                const opponent = actor.kind === 'player' ? 'enemy' : 'player';
                const target = this.rt.map().objects.find(o => o.type === opponent && o.x === cell.x && o.y === cell.y && !o.hidden);
                if (!target) return;
                this.send([...this.plan(), { kind: 'attack', targetId: target.id, bodyPart: this.bodyPart() }]);
                return;
            }
            case 'aim':
                this.send([...this.plan(), { kind: 'aim', x: cell.x, y: cell.y }]);
                return;
        }
    }

    equip(itemId: string | null): void {
        this.send([...this.plan(), { kind: 'equip', itemId }]);
    }

    useAid(itemId: string): void {
        this.send([...this.plan(), { kind: 'aid', itemId }]);
    }

    /** Desfaz o último quadrado (se o último passo é andar) ou o último passo. */
    undo(): void {
        const plan = [...this.plan()];
        const last = plan[plan.length - 1];
        if (!last) return;
        if (last.kind === 'move' && last.path.length > 1) plan[plan.length - 1] = { kind: 'move', path: last.path.slice(0, -1) };
        else plan.pop();
        this.send(plan);
    }

    clear(): void {
        this.send([]);
    }

    /** Executa o plano e passa a vez (plano vazio = só passa). */
    execute(): void {
        this.mode.set(null);
        this.rt.send('combat:execute', {});
    }

    /** Quem ataca digita o valor do dado físico. */
    roll(d20: number): Promise<unknown> {
        return this.rt.command('combat:roll', { d20 });
    }

    setConfig(changes: Partial<ReturnType<typeof this.config>>): void {
        this.rt.send('combat:setConfig', { changes });
    }

    dismissResults(): void {
        this.results.set([]);
    }

    private send(plan: PlanStep[]): void {
        this.rt.send('combat:setPlan', { plan });
    }
}
