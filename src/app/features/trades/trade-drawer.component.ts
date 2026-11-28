import { Component, computed, inject, signal } from "@angular/core";
import { pixelarticonsArrowsHorizontal } from "@ngxi/pixelarticons";
import { CardComponent } from "@shared/components/card/card.component";
import { IconComponent } from "@shared/components/icon/icon.component";
import { ModalComponent } from "@shared/components/modal/modal.component";
import { Player, PlayerInventoryEntry } from "@shared/models/player";
import { Trade, TradeSide } from "@shared/models/trade";
import { ItemsService } from "@shared/services/items.service";
import { PlayersService } from "@shared/services/players.service";
import { TradesService } from "@shared/services/trades.service";

type Side = 'offer' | 'request';

/**
 * Trocas entre jogadores — botão visível pra todo mundo na SESSÃO. O jogador
 * troca como o próprio personagem; o Mestre, como o selecionado em SESSÃO.
 * Propor não mexe em nada: só quando o outro aceita o servidor confere os dois
 * lados e troca tudo de uma vez.
 */
@Component({
    selector: 'pip-trade-drawer',
    template: `
    <pip-card (click)="open.set(!open())" title="Trocas entre jogadores" aria-label="Trocas entre jogadores" class="
        relative px-2! py-1.5! cursor-pointer select-none hover:outline-2 hover:outline-offset-2 hover:outline-white
    ">
        <pip-icon [icon]="icons.trade" size="24" />
        @if (trades.incoming().length) {
            <span class="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-0.5 flex items-center justify-center text-[10px] leading-none bg-lime-400 text-black font-black">{{ trades.incoming().length }}</span>
        }
    </pip-card>
    <pip-modal title="TROCAS" size="lg" [(open)]="open">
        <div class="flex flex-col gap-3 text-xs">
            @if (from(); as me) {
                <section class="flex flex-col gap-2 p-2 border border-white/30">
                    <div class="flex flex-row items-center gap-2">
                        <span class="opacity-60 font-black">NOVA TROCA:</span>
                        <span class="truncate">{{ me.label }}</span>
                        <span class="opacity-60">→</span>
                        <select class="field flex-1 min-w-0" [value]="toId() ?? ''" (change)="setTarget($any($event.target).value)">
                            <option value="">— ESCOLHA COM QUEM —</option>
                            @for (p of targets(); track p.id) {
                                <option [value]="p.id">{{ p.label }}</option>
                            }
                        </select>
                    </div>

                    @if (to(); as other) {
                        <div class="grid grid-cols-2 gap-2">
                            @for (side of sides; track side) {
                                <div class="flex flex-col gap-1 min-w-0">
                                    <span class="opacity-80 font-black">{{ side === 'offer' ? 'VOCÊ DÁ' : 'VOCÊ PEDE (DE ' + other.label + ')' }}</span>
                                    <div class="flex flex-row gap-1">
                                        <select #pick class="field flex-1 min-w-0">
                                            @for (entry of inventoryOf(side === 'offer' ? me : other); track entry.itemId) {
                                                <option [value]="entry.itemId">{{ itemLabel(entry.itemId) }} ({{ entry.quantity }})</option>
                                            } @empty {
                                                <option value="">— INVENTÁRIO VAZIO —</option>
                                            }
                                        </select>
                                        <input #qty class="field w-12" type="number" min="1" value="1" />
                                        <button type="button" class="px-2 border border-white/40 cursor-pointer hover:bg-white hover:text-black" (click)="addEntry(side, pick.value, qty.valueAsNumber)">+</button>
                                    </div>
                                    <div class="flex flex-col gap-0.5 min-h-6">
                                        @for (entry of draft()[side].items; track entry.itemId) {
                                            <div class="flex flex-row items-center gap-1">
                                                <span class="flex-1 truncate">{{ itemLabel(entry.itemId) }} x{{ entry.quantity }}</span>
                                                <button type="button" class="px-1 border border-red-500/60 text-red-400 cursor-pointer hover:bg-red-500 hover:text-black" (click)="removeEntry(side, entry.itemId)">✕</button>
                                            </div>
                                        }
                                    </div>
                                    <label class="flex flex-row items-center gap-1">
                                        <span class="opacity-60">TAMPAS</span>
                                        <input class="field w-20" type="number" min="0" [value]="draft()[side].coins" (change)="setCoins(side, $any($event.target).valueAsNumber)" />
                                        <span class="opacity-50">/ {{ (side === 'offer' ? me : other).coins }}</span>
                                    </label>
                                </div>
                            }
                        </div>
                        <button
                            type="button"
                            class="self-end px-3 py-1 border border-lime-500/60 text-lime-400 cursor-pointer hover:bg-lime-500 hover:text-black disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-lime-400"
                            [disabled]="draftEmpty()"
                            (click)="propose(me, other)"
                        >PROPOR TROCA</button>
                    }
                </section>
            } @else {
                <p class="opacity-60">SELECIONE UM JOGADOR EM "SESSÃO" PRA TROCAR.</p>
            }

            <section class="flex flex-col gap-1">
                <span class="opacity-60 font-black">PENDENTES</span>
                @for (trade of trades.visible(); track trade.id) {
                    <div class="flex flex-col gap-1 p-2 border" [class]="trades.canAccept(trade) ? 'border-lime-400/70' : 'border-white/30'">
                        <span class="font-black">{{ playerLabel(trade.fromPlayerId) }} → {{ playerLabel(trade.toPlayerId) }}</span>
                        <span><span class="opacity-60">DÁ:</span> {{ describe(trade.offer) }}</span>
                        <span><span class="opacity-60">PEDE:</span> {{ describe(trade.request) }}</span>
                        <div class="flex flex-row gap-1 justify-end">
                            @if (trades.canAccept(trade)) {
                                <button type="button" class="px-2 py-0.5 border border-lime-500/60 text-lime-400 cursor-pointer hover:bg-lime-500 hover:text-black" (click)="trades.accept(trade.id)">ACEITAR</button>
                            }
                            <button type="button" class="px-2 py-0.5 border border-red-500/60 text-red-400 cursor-pointer hover:bg-red-500 hover:text-black" (click)="trades.reject(trade.id)">
                                {{ isMine(trade) ? 'CANCELAR' : 'RECUSAR' }}
                            </button>
                        </div>
                    </div>
                } @empty {
                    <p class="opacity-60">NENHUMA TROCA PENDENTE.</p>
                }
            </section>
        </div>
    </pip-modal>
    `,
    styles: `
    .field {
        background: transparent;
        color: white;
        border: 1px solid rgba(255,255,255,0.4);
        padding: 0.125rem 0.25rem;
    }
    .field:focus { border-color: white; }
    option { background: black; }
    `,
    host: { class: 'block' },
    imports: [CardComponent, ModalComponent, IconComponent],
})
export class TradeDrawerComponent {
    protected readonly trades = inject(TradesService);
    private readonly players = inject(PlayersService);
    private readonly items = inject(ItemsService);

    protected readonly open = signal(false);
    protected readonly icons = { trade: pixelarticonsArrowsHorizontal };
    protected readonly sides: Side[] = ['offer', 'request'];

    /** Quem está trocando: o próprio personagem, ou (Mestre) o selecionado em SESSÃO. */
    protected readonly from = computed(() => this.players.me() ?? this.players.selected());
    protected readonly targets = computed(() => this.players.players().filter(p => p.id !== this.from()?.id && !p.inactive));
    protected readonly toId = signal<string | null>(null);
    protected readonly to = computed(() => this.targets().find(p => p.id === this.toId()) ?? null);

    protected readonly draft = signal<Record<Side, TradeSide>>(emptyDraft());
    protected readonly draftEmpty = computed(() => {
        const { offer, request } = this.draft();
        return !offer.items.length && !offer.coins && !request.items.length && !request.coins;
    });

    protected setTarget(id: string): void {
        this.toId.set(id || null);
        this.draft.set(emptyDraft());
    }

    protected inventoryOf(player: Player): PlayerInventoryEntry[] {
        return player.inventory.filter(e => e.quantity > 0);
    }

    protected addEntry(side: Side, itemId: string, quantity: number): void {
        const qty = Math.floor(quantity);
        if (!itemId || !Number.isFinite(qty) || qty <= 0) return;
        this.draft.update(d => {
            const items = d[side].items.some(e => e.itemId === itemId)
                ? d[side].items.map(e => e.itemId === itemId ? { ...e, quantity: e.quantity + qty } : e)
                : [...d[side].items, { itemId, quantity: qty }];
            return { ...d, [side]: { ...d[side], items } };
        });
    }

    protected removeEntry(side: Side, itemId: string): void {
        this.draft.update(d => ({ ...d, [side]: { ...d[side], items: d[side].items.filter(e => e.itemId !== itemId) } }));
    }

    protected setCoins(side: Side, value: number): void {
        const coins = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
        this.draft.update(d => ({ ...d, [side]: { ...d[side], coins } }));
    }

    protected async propose(from: Player, to: Player): Promise<void> {
        const { offer, request } = this.draft();
        try {
            await this.trades.propose(from.id, to.id, offer, request);
            this.draft.set(emptyDraft());
        } catch { /* a mensagem do servidor já aparece em RealtimeService.error */ }
    }

    protected isMine(trade: Trade): boolean {
        return trade.fromPlayerId === this.from()?.id;
    }

    protected itemLabel(itemId: string): string {
        return this.items.find(itemId)?.label ?? '???';
    }

    protected playerLabel(playerId: string): string {
        return this.players.players().find(p => p.id === playerId)?.label ?? '???';
    }

    protected describe(side: TradeSide): string {
        const parts = side.items.map(e => `${this.itemLabel(e.itemId)} x${e.quantity}`);
        if (side.coins) parts.push(`${side.coins} TAMPAS`);
        return parts.length ? parts.join(', ') : 'NADA';
    }
}

function emptyDraft(): Record<Side, TradeSide> {
    return { offer: { items: [], coins: 0 }, request: { items: [], coins: 0 } };
}
