import { Component, computed, effect, inject, signal } from "@angular/core";
import { AvailableAudios, AudioService } from "@shared/components/audio/audio.service";
import { CombatEvent } from "@shared/models/combat";
import { BODY_PARTS } from "@shared/models/combat-calculator";
import { CombatService } from "@shared/services/combat.service";
import { RealtimeService } from "@shared/services/realtime.service";
import { TurnService } from "@shared/services/turn.service";

/**
 * Dialog do D20 — aparece pra mesa toda. Com um ataque esperando o dado,
 * quem ataca (dono do player; o Mestre nos inimigos, e pode rolar por
 * qualquer um) rola o dado FÍSICO e digita o valor; o servidor calcula
 * acerto e dano e todos veem o resultado.
 */
@Component({
    selector: 'pip-combat-roll-dialog',
    template: `
    @if (pending() || combat.results().length) {
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
            <div class="w-80 flex flex-col gap-3 p-4 bg-black border-2 border-white text-xs">
                @if (pending(); as p) {
                    <p class="font-black text-sm">{{ p.attackerLabel }} → {{ p.targetLabel }}</p>
                    <p class="opacity-80">{{ p.weaponLabel }} · {{ p.action === 'shoot' ? 'TIRO NA ' + partLabel(p.bodyPart) : 'CORPO A CORPO' }} · DANO BASE {{ p.baseDamage }}</p>
                    <p>PRECISA TIRAR <span class="font-black text-lime-400">{{ p.required }}</span> OU MAIS NO D20 <span class="opacity-60">(20 = CRÍTICO, 1 = FALHA)</span></p>
                    @if (canRoll()) {
                        <div class="flex flex-row items-center gap-2">
                            <input
                                #d20
                                type="number" min="1" max="20" placeholder="D20"
                                class="w-20 text-center text-2xl font-black bg-transparent border-2 border-white p-1"
                                (keydown.enter)="submit(d20.valueAsNumber)"
                            />
                            <button
                                type="button"
                                class="flex-1 py-2 border-2 border-lime-500 text-lime-400 font-black cursor-pointer hover:bg-lime-500 hover:text-black disabled:opacity-30"
                                [disabled]="sending()"
                                (click)="submit(d20.valueAsNumber)"
                            >ROLEI!</button>
                        </div>
                        <span class="opacity-60">ROLE O DADO DE VERDADE E DIGITE O QUE SAIU.</span>
                    } @else {
                        <p class="text-amber-300 animate-pulse">AGUARDANDO {{ p.attackerLabel }} ROLAR O DADO...</p>
                    }
                }

                @for (event of combat.results(); track $index) {
                    <div class="flex flex-col gap-1 p-2 border" [class]="borderFor(event)">
                        @switch (event.kind) {
                            @case ('attack') {
                                <p class="font-black">{{ event.attackerLabel }} → {{ event.targetLabel }}</p>
                                <div class="flex flex-row items-center gap-3">
                                    <span class="size-12 shrink-0 flex items-center justify-center border-2 text-2xl font-black" [class]="event.outcome === 'hit' ? 'border-lime-400 text-lime-400' : 'border-red-400 text-red-400'">{{ event.d20 }}</span>
                                    <div class="flex flex-col">
                                        <span>RESULTADO {{ event.result }} / PRECISAVA {{ event.required }}</span>
                                        <span class="font-black" [class]="event.outcome === 'hit' ? 'text-lime-400' : 'text-red-400'">
                                            {{ event.critical === 'success' ? 'CRÍTICO! ' : event.critical === 'failure' ? 'FALHA CRÍTICA! ' : '' }}{{ event.outcome === 'hit' ? 'ACERTOU' : 'ERROU' }}
                                        </span>
                                        @if (event.outcome === 'hit') {
                                            <span>DANO {{ event.damage }} (×{{ event.multiplier }}){{ event.bodyPart ? ' · ' + partLabel(event.bodyPart) : '' }}</span>
                                        }
                                    </div>
                                </div>
                            }
                            @case ('overwatch') {
                                <p class="font-black text-amber-300">NA MIRA! {{ event.attackerLabel }} → {{ event.targetLabel }}</p>
                                <span>{{ event.weaponLabel }} · DANO {{ event.damage }} (×{{ event.multiplier }})</span>
                            }
                            @default {
                                <span>{{ event.text }}</span>
                            }
                        }
                        @for (effect of event.effects ?? []; track effect) {
                            <span class="opacity-70">EFEITO: {{ effect }}</span>
                        }
                        @if (event.killed) {
                            <span class="font-black text-red-400">{{ event.targetLabel }} CAIU!</span>
                        }
                    </div>
                }
                @if (combat.results().length && !pending()) {
                    <button type="button" class="py-1 border border-white/60 cursor-pointer hover:bg-white hover:text-black" (click)="combat.dismissResults()">OK</button>
                }
            </div>
        </div>
    }
    `,
    host: { class: 'contents' },
})
export class CombatRollDialogComponent {
    protected readonly combat = inject(CombatService);
    private readonly turn = inject(TurnService);
    private readonly rt = inject(RealtimeService);
    private readonly audio = inject(AudioService);

    protected readonly pending = computed(() => this.turn.turn().pending);
    protected readonly sending = signal(false);

    /** Quem rola: o dono do player atacante; nos inimigos (rollerUserId null) o Mestre — que também pode rolar por qualquer um. */
    protected readonly canRoll = computed(() => {
        const p = this.pending();
        const me = this.rt.me();
        return !!p && !!me && (me.isMaster || p.rollerUserId === me.id);
    });

    constructor() {
        // Som a cada resultado novo que chega.
        let seen = 0;
        effect(() => {
            const results = this.combat.results();
            for (const event of results.slice(seen)) {
                const hit = event.kind === 'overwatch' || (event.kind === 'attack' && event.outcome === 'hit');
                this.audio.playInstantAudio(hit ? AvailableAudios.PipboyDamage : AvailableAudios.PipboyError);
            }
            seen = results.length;
        });
    }

    protected async submit(value: number): Promise<void> {
        if (!Number.isInteger(value) || value < 1 || value > 20 || this.sending()) return;
        this.sending.set(true);
        try {
            this.combat.dismissResults();
            await this.combat.roll(value);
        } catch { /* erro já aparece em RealtimeService.error */ } finally {
            this.sending.set(false);
        }
    }

    protected partLabel(part: string): string {
        return BODY_PARTS.find(b => b.value === part)?.label ?? part;
    }

    protected borderFor(event: CombatEvent): string {
        if (event.kind === 'info') return 'border-white/30';
        return event.kind === 'overwatch' || event.outcome === 'hit' ? 'border-lime-400/60' : 'border-red-400/60';
    }
}
