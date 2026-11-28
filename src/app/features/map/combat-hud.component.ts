import { Component, computed, inject } from "@angular/core";
import { PLAN_STEP_LABELS, PlanStep, planCost } from "@shared/models/combat";
import { BODY_PARTS } from "@shared/models/combat-calculator";
import { CombatService, PlanMode } from "@shared/services/combat.service";
import { ItemsService } from "@shared/services/items.service";
import { MapService } from "@shared/services/map.service";
import { PlayersService } from "@shared/services/players.service";
import { TurnService } from "@shared/services/turn.service";

/**
 * Painel do turno de combate, por cima do mapa. Todo mundo vê de quem é a
 * vez, o AP e o plano; quem joga o ator (dono ou Mestre) monta o plano:
 * escolhe o modo e clica no mapa (ANDAR = destino, ATACAR = alvo, MIRAR =
 * quadrado), troca arma/usa item pelos selects, e EXECUTAR roda tudo e passa a vez.
 */
@Component({
    selector: 'pip-combat-hud',
    template: `
    @if (turn.actor(); as actor) {
        <div class="flex flex-col gap-1 p-1.5 bg-black/90 border text-[10px] leading-tight" [style.border-color]="actor.color">
            <div class="flex flex-row items-center gap-2">
                <span class="size-2 shrink-0 rounded-full" [style.background-color]="actor.color"></span>
                <span class="font-black truncate">{{ actor.kind === 'enemy' ? 'INIMIGO: ' : '' }}{{ actor.label }}</span>
                <span class="ml-auto shrink-0" [class.text-red-400]="combat.remaining() < 0">AP {{ combat.remaining() }}/{{ combat.budget() }}</span>
            </div>
            <div class="h-1 bg-white/15">
                <div class="h-full bg-lime-400" [style.width.%]="apPercent()"></div>
            </div>

            @if (turn.executing()) {
                <span class="text-amber-300">EXECUTANDO O TURNO...</span>
            } @else if (combat.canPlan()) {
                <div class="flex flex-row flex-wrap gap-1">
                    @for (m of modes; track m.value) {
                        <button
                            type="button"
                            class="px-1.5 py-0.5 border cursor-pointer"
                            [class]="combat.mode() === m.value ? 'bg-white text-black border-white' : 'border-white/40 hover:bg-white/20'"
                            [title]="m.hint"
                            (click)="combat.setMode(m.value)"
                        >{{ m.label }} ({{ costOf(m.value) }})</button>
                    }
                    @if (combat.mode() === 'attack') {
                        <select class="field" [value]="combat.bodyPart()" (change)="combat.bodyPart.set($any($event.target).value)" title="Onde mirar o ataque">
                            @for (b of bodyParts; track b.value) {
                                <option [value]="b.value">{{ b.label }}</option>
                            }
                        </select>
                    }
                </div>
                @if (actor.player; as player) {
                    <div class="flex flex-row gap-1">
                        <select class="field flex-1 min-w-0" (change)="onEquip($event)" [title]="'Trocar arma (' + combat.config().costs.equip + ' AP)'">
                            <option value="">TROCAR ARMA ({{ combat.config().costs.equip }})...</option>
                            <option value="__none">— DESARMADO —</option>
                            @for (w of weapons(); track w.id) {
                                <option [value]="w.id">{{ w.label }}</option>
                            }
                        </select>
                        <select class="field flex-1 min-w-0" (change)="onAid($event)" [title]="'Usar item (' + combat.config().costs.aid + ' AP)'">
                            <option value="">USAR ITEM ({{ combat.config().costs.aid }})...</option>
                            @for (a of aids(); track a.id) {
                                <option [value]="a.id">{{ a.label }} x{{ a.quantity }}</option>
                            }
                        </select>
                    </div>
                }
                <span class="opacity-60">ARMA: {{ combat.weapon()?.label ?? '—' }} · DANO {{ combat.weapon()?.damage ?? 0 }} · ALCANCE {{ combat.weapon()?.range ?? 0 }}</span>
            }

            @if (combat.plan().length) {
                <ol class="flex flex-col gap-0.5 max-h-20 overflow-auto">
                    @for (step of combat.plan(); track $index) {
                        <li class="flex flex-row justify-between gap-2">
                            <span class="truncate">{{ $index + 1 }}. {{ describe(step) }}</span>
                            <span class="shrink-0 opacity-60">{{ stepCost(step) }}</span>
                        </li>
                    }
                </ol>
            } @else if (!turn.executing()) {
                <span class="opacity-50">{{ combat.canPlan() ? 'ESCOLHA UMA AÇÃO E CLIQUE NO MAPA.' : actor.label + ' ESTÁ PLANEJANDO...' }}</span>
            }

            @if (combat.canPlan()) {
                <div class="flex flex-row gap-1">
                    <button type="button" class="flex-1 px-1.5 py-0.5 border border-white/40 cursor-pointer hover:bg-white hover:text-black disabled:opacity-30" [disabled]="!combat.plan().length" (click)="combat.undo()">DESFAZER</button>
                    <button type="button" class="flex-1 px-1.5 py-0.5 border border-white/40 cursor-pointer hover:bg-white hover:text-black disabled:opacity-30" [disabled]="!combat.plan().length" (click)="combat.clear()">LIMPAR</button>
                    <button type="button" class="flex-2 px-1.5 py-0.5 border border-lime-500/70 text-lime-400 font-black cursor-pointer hover:bg-lime-500 hover:text-black" (click)="combat.execute()">
                        {{ combat.plan().length ? 'EXECUTAR E PASSAR' : 'PASSAR A VEZ' }}
                    </button>
                </div>
            }
        </div>
    }
    `,
    styles: `
    .field { background: black; color: white; border: 1px solid rgba(255,255,255,0.4); padding: 0 0.25rem; }
    `,
    host: { class: 'block' },
})
export class CombatHudComponent {
    protected readonly combat = inject(CombatService);
    protected readonly turn = inject(TurnService);
    private readonly items = inject(ItemsService);
    private readonly map = inject(MapService);
    private readonly players = inject(PlayersService);

    protected readonly bodyParts = BODY_PARTS;
    protected readonly modes: { value: PlanMode; label: string; hint: string }[] = [
        { value: 'move', label: 'ANDAR', hint: 'Clique no destino — o caminho vai quadrado a quadrado (AP por quadrado)' },
        { value: 'attack', label: 'ATACAR', hint: 'Clique num oponente dentro do alcance (área pintada)' },
        { value: 'aim', label: 'MIRAR', hint: 'Clique num quadrado no alcance: quem entrar nele até o seu próximo turno toma o tiro com bônus' },
    ];

    protected readonly apPercent = computed(() => {
        const budget = this.combat.budget();
        return budget > 0 ? Math.max(0, Math.min(100, (this.combat.remaining() / budget) * 100)) : 0;
    });

    private readonly inventory = computed(() => this.turn.actor()?.player?.inventory ?? []);
    protected readonly weapons = computed(() => this.inventory()
        .map(e => this.items.find(e.itemId))
        .filter(i => i?.category === 'weapon')
        .map(i => ({ id: i!.id, label: i!.label })));
    protected readonly aids = computed(() => this.inventory()
        .map(e => ({ item: this.items.find(e.itemId), quantity: e.quantity }))
        .filter(({ item }) => item?.category === 'aid')
        .map(({ item, quantity }) => ({ id: item!.id, label: item!.label, quantity })));

    protected costOf(kind: PlanMode): number {
        return this.combat.config().costs[kind];
    }

    protected stepCost(step: PlanStep): number {
        return planCost([step], this.combat.config());
    }

    protected describe(step: PlanStep): string {
        const label = PLAN_STEP_LABELS[step.kind];
        switch (step.kind) {
            case 'move': return `${label} ${step.path.length} QUADRADO(S)`;
            case 'attack': {
                const target = this.map.objects().find(o => o.id === step.targetId);
                const part = BODY_PARTS.find(b => b.value === step.bodyPart)?.label ?? '';
                return `${label} ${this.tokenLabel(target)} (${part})`;
            }
            case 'aim': return `${label} NO QUADRADO`;
            case 'equip': return `${label}: ${step.itemId ? this.items.find(step.itemId)?.label ?? '?' : 'DESARMADO'}`;
            case 'aid': return `${label}: ${this.items.find(step.itemId)?.label ?? '?'}`;
        }
    }

    protected onEquip(event: Event): void {
        const select = event.target as HTMLSelectElement;
        if (select.value) this.combat.equip(select.value === '__none' ? null : select.value);
        select.value = '';
    }

    protected onAid(event: Event): void {
        const select = event.target as HTMLSelectElement;
        if (select.value) this.combat.useAid(select.value);
        select.value = '';
    }

    /** Label do token; player sem label usa o nome do personagem (auto-label). */
    private tokenLabel(object: { label: string; playerId?: string } | undefined): string {
        if (!object) return '?';
        return object.label || this.players.players().find(p => p.id === object.playerId)?.label || 'ALVO';
    }
}
