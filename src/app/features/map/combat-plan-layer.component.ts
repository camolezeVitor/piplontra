import { Component, computed, inject } from "@angular/core";
import { GridPoint } from "@shared/models/combat";
import { CombatService } from "@shared/services/combat.service";
import { MapService } from "@shared/services/map.service";
import { TurnService } from "@shared/services/turn.service";

const TILE = 16;
const center = (p: GridPoint) => ({ x: p.x * TILE + TILE / 2, y: p.y * TILE + TILE / 2 });

interface Line {
    from: { x: number; y: number };
    to: { x: number; y: number };
}

/**
 * Plano do turno desenhado no mundo (dentro do pan-zoom), visível pra todo
 * mundo: setas do caminho quadrado a quadrado (estilo seta de xadrez), linha
 * tracejada até cada alvo, quadrados na mira (overwatch) e — só pra quem
 * planeja, no modo ATACAR/MIRAR — o alcance a partir de onde o ator termina.
 */
@Component({
    selector: 'pip-combat-plan-layer',
    template: `
    @if (showRange()) {
        @for (cell of combat.rangeCells(); track cell.x + '_' + cell.y) {
            <div
                class="absolute pointer-events-none"
                [style.left.px]="cell.x * tile" [style.top.px]="cell.y * tile"
                [style.width.px]="tile" [style.height.px]="tile"
                [style.background-color]="color()"
                style="opacity: 0.18"
            ></div>
        }
    }
    @for (ow of overwatch(); track ow.id) {
        <div
            class="absolute pointer-events-none border border-dashed border-amber-300 bg-amber-300/20 flex items-center justify-center"
            [style.left.px]="ow.x * tile" [style.top.px]="ow.y * tile"
            [style.width.px]="tile" [style.height.px]="tile"
            title="Na mira"
        ><i class="fa-solid fa-crosshairs text-[9px] text-amber-300"></i></div>
    }
    @if (ghost(); as g) {
        <div
            class="absolute pointer-events-none border border-dashed"
            [style.left.px]="g.x * tile" [style.top.px]="g.y * tile"
            [style.width.px]="tile" [style.height.px]="tile"
            [style.border-color]="color()"
            style="opacity: 0.8"
        ></div>
    }
    <svg class="absolute top-0 left-0 overflow-visible pointer-events-none" width="1" height="1">
        <defs>
            <marker id="pip-plan-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" [attr.fill]="color()" />
            </marker>
        </defs>
        @for (path of movePaths(); track $index) {
            <polyline
                [attr.points]="path"
                fill="none" [attr.stroke]="color()" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"
                stroke-opacity="0.85" marker-end="url(#pip-plan-arrow)"
            />
        }
        @for (line of attackLines(); track $index) {
            <line
                [attr.x1]="line.from.x" [attr.y1]="line.from.y" [attr.x2]="line.to.x" [attr.y2]="line.to.y"
                stroke="#f87171" stroke-width="1.5" stroke-dasharray="3 2"
            />
            <circle [attr.cx]="line.to.x" [attr.cy]="line.to.y" r="6" fill="none" stroke="#f87171" stroke-width="1.5" />
        }
        @for (line of overwatchLines(); track $index) {
            <line
                [attr.x1]="line.from.x" [attr.y1]="line.from.y" [attr.x2]="line.to.x" [attr.y2]="line.to.y"
                stroke="#fcd34d" stroke-width="1.5" stroke-dasharray="2 2" stroke-opacity="0.8"
            />
        }
        @for (line of aimLines(); track $index) {
            <line
                [attr.x1]="line.from.x" [attr.y1]="line.from.y" [attr.x2]="line.to.x" [attr.y2]="line.to.y"
                stroke="#fcd34d" stroke-width="1" stroke-dasharray="1 2"
            />
        }
        @if (pendingLine(); as line) {
            <line
                [attr.x1]="line.from.x" [attr.y1]="line.from.y" [attr.x2]="line.to.x" [attr.y2]="line.to.y"
                stroke="#ef4444" stroke-width="2.5"
            />
        }
    </svg>
    `,
    host: { class: 'contents' },
})
export class CombatPlanLayerComponent {
    protected readonly combat = inject(CombatService);
    private readonly turn = inject(TurnService);
    private readonly map = inject(MapService);
    protected readonly tile = TILE;

    protected readonly color = computed(() => this.turn.actor()?.color ?? '#ffffff');
    protected readonly showRange = computed(() => this.combat.canPlan() && (this.combat.mode() === 'attack' || this.combat.mode() === 'aim'));
    protected readonly overwatch = computed(() => this.turn.turn().overwatch);

    private readonly objectAt = (id: string) => this.map.visibleObjects().find(o => o.id === id);

    /** Uma polyline por passo de andar, emendando de onde o passo anterior terminou. */
    protected readonly movePaths = computed(() => {
        const sim = this.combat.simulation();
        if (!sim) return [];
        const plan = this.combat.plan();
        return plan.flatMap((step, i) => {
            if (step.kind !== 'move' || !step.path.length) return [];
            const from = i === 0 ? sim.start : sim.positions[i - 1];
            return [[from, ...step.path].map(center).map(p => `${p.x},${p.y}`).join(' ')];
        });
    });

    protected readonly attackLines = computed<Line[]>(() => {
        const sim = this.combat.simulation();
        if (!sim) return [];
        return this.combat.plan().flatMap((step, i) => {
            if (step.kind !== 'attack') return [];
            const target = this.objectAt(step.targetId);
            return target ? [{ from: center(sim.positions[i]), to: center(target) }] : [];
        });
    });

    /** Mira ativa (de qualquer ator, valendo nos turnos seguintes): linha do token de quem mirou até o quadrado. */
    protected readonly overwatchLines = computed<Line[]>(() => this.overwatch().flatMap(ow => {
        const watcher = this.objectAt(ow.tokenId);
        return watcher ? [{ from: center(watcher), to: center(ow) }] : [];
    }));

    protected readonly aimLines = computed<Line[]>(() => {
        const sim = this.combat.simulation();
        if (!sim) return [];
        return this.combat.plan().flatMap((step, i) => step.kind === 'aim' ? [{ from: center(sim.positions[i]), to: center(step) }] : []);
    });

    /** Onde o ator termina o plano, se andou. */
    protected readonly ghost = computed(() => {
        const sim = this.combat.simulation();
        if (!sim || (sim.end.x === sim.start.x && sim.end.y === sim.start.y)) return null;
        return sim.end;
    });

    protected readonly pendingLine = computed<Line | null>(() => {
        const pending = this.turn.turn().pending;
        if (!pending) return null;
        const a = this.objectAt(pending.attackerTokenId);
        const b = this.objectAt(pending.targetTokenId);
        return a && b ? { from: center(a), to: center(b) } : null;
    });
}
