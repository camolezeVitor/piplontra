import { Component, computed, inject, signal } from "@angular/core";
import { pixelarticonsEdit, pixelarticonsMoon, pixelarticonsPlay } from "@ngxi/pixelarticons";
import { AvailableAudios, AudioService } from "@shared/components/audio/audio.service";
import { IconComponent } from "@shared/components/icon/icon.component";
import { PopoverComponent } from "@shared/components/popover/popover.component";
import { Player } from "@shared/models/player";
import { AdminService } from "@shared/services/admin.service";
import { BloodEffectService } from "@shared/services/blood-effect.service";
import { MapService } from "@shared/services/map.service";
import { PlayersService } from "@shared/services/players.service";
import { RealtimeService } from "@shared/services/realtime.service";
import { TurnService } from "@shared/services/turn.service";

type AdjustableStat = 'hp' | 'ap' | 'rads' | 'coins' | 'xp';

/** Um rosto na faixa da party: um personagem, ou (no combate) um inimigo na fila de turnos. */
interface Member {
    kind: 'player' | 'enemy';
    id: string;
    label: string;
    color: string;
    image: string | null;
    hp: number;
    maxHp: number;
    ap: number | null;
    maxAp: number | null;
    level: number | null;
    stars: number;
    player: Player | null;
    /** É a vez dele. */
    isTurn: boolean;
    /** É o próximo da fila. */
    isNext: boolean;
    /** No combate, fora da roda (inativo ou sem token no mapa). */
    out: boolean;
}

/**
 * Faixa da party, embaixo da tela — todo mundo vê todo mundo, sempre.
 * Exploração: os personagens (ativos primeiro). Combate: a fila de turnos
 * (jogadores e inimigos), com quem joga em destaque (brilho na cor dele,
 * pulinho) e o resto esmaecido — a ideia é bater o olho e saber de quem é a vez.
 * Clicar abre o Pip-Boy do personagem (jogador: só o próprio; Mestre: qualquer um).
 */
@Component({
    selector: 'pip-party-bar',
    template: `
    <div class="flex flex-row items-end justify-center gap-3 px-4 pt-5 pb-2 overflow-x-auto">
        @for (m of members(); track m.kind + m.id) {
            <div
                class="relative shrink-0 flex flex-col transition-all duration-300 ease-out"
                [class.pip-hop]="m.isTurn && turn.active()"
                [class.opacity-45]="dimmed(m)"
                [class.grayscale]="dimmed(m)"
                [class.z-10]="m.isTurn"
            >
                @if (m.isTurn && turn.active()) {
                    <span class="absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 text-[10px] font-black bg-white text-black whitespace-nowrap">
                        {{ m.player && m.player.userId === me()?.id ? 'SUA VEZ' : 'VEZ' }}
                    </span>
                } @else if (m.isNext) {
                    <span class="absolute -top-4 left-1/2 -translate-x-1/2 text-[9px] opacity-70 whitespace-nowrap">PRÓXIMO</span>
                }

                <button
                    type="button"
                    class="w-44 flex flex-row gap-2 p-1.5 bg-black border text-left select-none"
                    [class]="m.isTurn && turn.active() ? 'pip-turn-glow' : ''"
                    [class.cursor-pointer]="canOpen(m)"
                    [class.cursor-default]="!canOpen(m)"
                    [style.border-color]="m.color"
                    [style.--pip-glow]="m.color"
                    [style.outline]="isOpen(m) ? '1px dashed rgba(255,255,255,.7)' : null"
                    [style.outline-offset.px]="3"
                    [title]="title(m)"
                    (click)="open(m)"
                >
                    @if (m.image || m.kind === 'player') {
                        <img
                            [src]="m.image || '/players/ex1.png'"
                            [alt]="m.label"
                            class="size-12 shrink-0 object-cover object-top border bg-white/10"
                            [style.border-color]="m.color"
                            style="image-rendering: pixelated"
                        />
                    } @else {
                        <span class="size-12 shrink-0 flex items-center justify-center border bg-red-500/20 text-red-400" [style.border-color]="m.color">
                            <i class="fa-solid fa-skull"></i>
                        </span>
                    }
                    <div class="min-w-0 flex-1 flex flex-col gap-0.5">
                        <div class="flex flex-row items-center gap-1">
                            <span class="truncate text-xs font-black">{{ m.label }}</span>
                            @if (m.level) {
                                <span class="ml-auto shrink-0 text-[9px] opacity-60">LV{{ m.level }}</span>
                            } @else if (m.stars) {
                                <span class="ml-auto shrink-0 text-[9px] text-yellow-300">{{ '★'.repeat(m.stars) }}</span>
                            }
                        </div>
                        <div class="flex flex-col gap-0.5" [title]="'HP ' + m.hp + '/' + m.maxHp">
                            <div class="h-1.5 bg-white/15"><div class="h-full transition-all duration-500" [class]="hpColor(m)" [style.width.%]="pct(m.hp, m.maxHp)"></div></div>
                            @if (m.maxAp !== null) {
                                <div class="h-1 bg-white/15" [title]="'AP ' + m.ap + '/' + m.maxAp"><div class="h-full bg-sky-400 transition-all duration-500" [style.width.%]="pct(m.ap ?? 0, m.maxAp)"></div></div>
                            }
                        </div>
                        <div class="flex flex-row items-center gap-1 text-[9px] leading-none">
                            <span class="opacity-70">HP {{ m.hp }}</span>
                            @if (m.ap !== null) { <span class="opacity-70">AP {{ m.ap }}</span> }
                            @if (badge(m); as b) {
                                <span class="ml-auto px-0.5 border border-white/50">{{ b }}</span>
                            }
                        </div>
                    </div>
                </button>

                @if (admin.isAdmin() && m.player; as player) {
                    <div class="flex flex-row justify-center gap-1 pt-1">
                        @if (!player.inactive && !m.isTurn) {
                            <button type="button" class="tool" title="Dar a vez" aria-label="Dar a vez" (click)="turn.setTurn(player.id)"><pip-icon [icon]="icons.giveTurn" size="16" /></button>
                        }
                        <button type="button" class="tool" [class.bg-white/20]="player.inactive"
                            [title]="player.inactive ? 'Reativar' : 'Inativar (fora da sessão)'" [attr.aria-label]="player.inactive ? 'Reativar' : 'Inativar'"
                            (click)="players.setInactive(player.id, !player.inactive)"><pip-icon [icon]="icons.inactive" size="16" /></button>
                        <button #adjustBtn type="button" class="tool" title="Ajustar HP, AP, RADS, CAPS e XP" aria-label="Ajustar atributos" (click)="adjustOpenId.set(player.id)"><pip-icon [icon]="icons.edit" size="16" /></button>
                        <pip-popover [open]="adjustOpenId() === player.id" (openChange)="adjustOpenId.set($event ? player.id : null)" [anchor]="adjustBtn">
                            <div class="flex flex-col gap-1.5 w-64 text-xs">
                                <p class="font-black opacity-80 truncate">{{ player.label }}</p>
                                @for (stat of adjustableStats; track stat.key) {
                                    <div class="flex flex-row items-center gap-1">
                                        <span class="w-10 shrink-0 font-black">{{ stat.label }}</span>
                                        <span class="w-16 shrink-0 opacity-70 truncate">{{ statValue(player, stat.key) }}</span>
                                        <input #amount type="number" min="1" [value]="stat.step" class="field w-12 min-w-0" />
                                        <button type="button" class="px-2 py-0.5 border border-red-500/60 text-red-400 cursor-pointer hover:bg-red-500 hover:text-black" (click)="adjust(player, stat.key, -amount.valueAsNumber, $event)">−</button>
                                        <button type="button" class="px-2 py-0.5 border border-lime-500/60 text-lime-400 cursor-pointer hover:bg-lime-500 hover:text-black" (click)="adjust(player, stat.key, amount.valueAsNumber, $event)">+</button>
                                    </div>
                                }
                            </div>
                        </pip-popover>
                    </div>
                }
            </div>
        } @empty {
            <p class="text-xs opacity-60 py-6">NENHUM PERSONAGEM NA SESSÃO.</p>
        }
    </div>
    `,
    styles: `
    .tool {
        display: flex; align-items: center; padding: 0 2px;
        border: 1px solid rgba(255,255,255,.35); cursor: pointer;
    }
    .tool:hover { background: white; color: black; }
    .field { background: transparent; color: white; border: 1px solid rgba(255,255,255,0.4); padding: 0.125rem 0.25rem; }
    `,
    host: { class: 'block' },
    imports: [IconComponent, PopoverComponent],
})
export class PartyBarComponent {
    protected readonly players = inject(PlayersService);
    protected readonly turn = inject(TurnService);
    protected readonly admin = inject(AdminService);
    private readonly rt = inject(RealtimeService);
    private readonly map = inject(MapService);
    private readonly audio = inject(AudioService);
    private readonly bloodEffect = inject(BloodEffectService);

    protected readonly me = this.rt.me;
    protected readonly icons = { giveTurn: pixelarticonsPlay, inactive: pixelarticonsMoon, edit: pixelarticonsEdit };
    protected readonly adjustOpenId = signal<string | null>(null);

    protected readonly members = computed<Member[]>(() => {
        const all = this.players.players();
        const fromPlayer = (p: Player, extra: Partial<Member> = {}): Member => ({
            kind: 'player', id: p.id, label: p.label, color: p.color, image: p.image, hp: p.hp, maxHp: p.maxHp,
            ap: p.ap, maxAp: p.maxAp, level: p.level, stars: 0, player: p, isTurn: false, isNext: false, out: false, ...extra,
        });

        if (!this.turn.active()) {
            return [...all.filter(p => !p.inactive), ...all.filter(p => p.inactive)].map(p => fromPlayer(p));
        }

        const order = this.turn.order();
        const turn = this.turn.turn();
        const currentIndex = order.findIndex(a => a.kind === 'player' ? a.id === turn.playerId : a.id === turn.enemyId);
        const nextIndex = order.length > 1 && currentIndex !== -1 ? (currentIndex + 1) % order.length : -1;
        const inOrder: Member[] = order.flatMap((actor, i) => {
            const flags = { isTurn: i === currentIndex, isNext: i === nextIndex };
            if (actor.kind === 'player') {
                const p = all.find(pl => pl.id === actor.id);
                return p ? [fromPlayer(p, flags)] : [];
            }
            const o = this.map.objects().find(obj => obj.id === actor.id);
            if (!o) return [];
            return [{
                kind: 'enemy' as const, id: o.id, label: o.label || 'INIMIGO', color: '#ef4444', image: o.backgroundImage,
                hp: o.hp ?? 0, maxHp: o.maxHp ?? 0, ap: null, maxAp: null, level: null, stars: o.difficultyStars ?? 0,
                player: null, ...flags, out: false,
            }];
        });
        const outside = all.filter(p => !order.some(a => a.kind === 'player' && a.id === p.id)).map(p => fromPlayer(p, { out: true }));
        return [...inOrder, ...outside];
    });

    /** Esmaecido: no combate, quem não está na vez; fora dele, só os inativos. */
    protected dimmed(m: Member): boolean {
        if (m.player?.inactive || m.out) return true;
        return this.turn.active() && !m.isTurn;
    }

    protected canOpen(m: Member): boolean {
        return !!m.player && this.players.canSelect(m.player);
    }

    protected isOpen(m: Member): boolean {
        return !!m.player && this.admin.isAdmin() && this.players.selectedId() === m.player.id;
    }

    protected open(m: Member): void {
        if (!m.player || !this.canOpen(m)) return;
        this.audio.playInstantAudio(AvailableAudios.PipboySelect);
        this.players.select(m.player.id);
    }

    protected title(m: Member): string {
        if (m.kind === 'enemy') return `${m.label} — HP ${m.hp}/${m.maxHp}`;
        return this.canOpen(m) ? `Abrir o Pip-Boy de ${m.label}` : m.label;
    }

    protected badge(m: Member): string | null {
        const p = m.player;
        if (m.kind === 'enemy') return 'INIMIGO';
        if (!p) return null;
        if (p.inactive) return 'INATIVO';
        if (m.out) return 'FORA';
        if (p.userId && p.userId === this.me()?.id) return 'VOCÊ';
        if (!p.userId && this.admin.isAdmin()) return 'SEM DONO';
        return null;
    }

    protected pct(value: number, max: number): number {
        return max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
    }

    protected hpColor(m: Member): string {
        const p = this.pct(m.hp, m.maxHp);
        return p > 60 ? 'bg-lime-400' : p > 30 ? 'bg-yellow-400' : 'bg-red-500';
    }

    // ---- ajustes rápidos do Mestre (eram do painel SESSÃO) ----

    protected readonly adjustableStats: { key: AdjustableStat; label: string; step: number }[] = [
        { key: 'hp', label: 'HP', step: 10 },
        { key: 'ap', label: 'AP', step: 10 },
        { key: 'rads', label: 'RADS', step: 10 },
        { key: 'coins', label: 'CAPS', step: 10 },
        { key: 'xp', label: 'XP', step: 50 },
    ];

    protected statValue(player: Player, key: AdjustableStat): string {
        switch (key) {
            case 'hp': return `${player.hp}/${player.maxHp}`;
            case 'ap': return `${player.ap}/${player.maxAp}`;
            case 'rads': return `${player.rads}`;
            case 'coins': return `${player.coins}`;
            case 'xp': return `${player.xp} · LV${player.level}`;
        }
    }

    protected adjust(player: Player, key: AdjustableStat, amount: number, event: MouseEvent): void {
        if (!Number.isFinite(amount) || amount === 0) return;
        switch (key) {
            case 'hp':
                this.players.adjustHp(player.id, amount);
                if (amount < 0) {
                    this.audio.playInstantAudio(AvailableAudios.PipboyDamage);
                    this.bloodEffect.burst(event.clientX, event.clientY);
                }
                break;
            case 'ap': this.players.adjustAp(player.id, amount); break;
            case 'rads': this.players.adjustRads(player.id, amount); break;
            case 'coins': this.players.adjustCoins(player.id, amount); break;
            case 'xp': this.players.adjustXp(player.id, amount); break;
        }
    }
}
