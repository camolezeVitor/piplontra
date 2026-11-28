import { TestBed } from '@angular/core/testing';
import { createMapObject, createEmptyGameMap } from '@shared/models/game-map';
import { createPlayer } from '@shared/models/player';
import { createTurn } from '@shared/models/turn';
import { CombatService, kingPath } from '@shared/services/combat.service';
import { RealtimeService } from '@shared/services/realtime.service';

const ANA = { id: 'u-a', username: 'ana', nickname: 'Ana', avatar: null, color: '#fff', isMaster: false };

describe('CombatService', () => {
    let rt: RealtimeService;
    let combat: CombatService;
    let send: jasmine.Spy;

    beforeEach(() => {
        TestBed.configureTestingModule({});
        rt = TestBed.inject(RealtimeService);
        combat = TestBed.inject(CombatService);
        send = spyOn(rt, 'send');
        rt.me.set(ANA);
        rt.players.set([createPlayer({ id: 'p-a', label: 'Ana', userId: 'u-a' })]);
        rt.map.set({
            ...createEmptyGameMap(),
            objects: [
                createMapObject({ id: 'tok', type: 'player', playerId: 'p-a', x: 0, y: 0 }),
                createMapObject({ id: 'raider', type: 'enemy', x: 1, y: 3 }),
            ],
        });
        rt.turn.set({ ...createTurn(), playerId: 'p-a', ap: 100 });
    });

    it('kingPath anda em diagonal e depois reto, sem incluir a origem', () => {
        expect(kingPath({ x: 0, y: 0 }, { x: 2, y: 3 })).toEqual([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 3 }]);
        expect(kingPath({ x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
    });

    it('só planeja na própria vez e com um modo ligado', () => {
        expect(combat.canPlan()).toBeTrue();
        expect(combat.planning()).toBeFalse();
        combat.setMode('move');
        expect(combat.planning()).toBeTrue();
        rt.me.set({ ...ANA, id: 'u-b' });
        expect(combat.canPlan()).toBeFalse();
    });

    it('ANDAR emenda o caminho no último passo de andar', () => {
        combat.setMode('move');
        combat.onTap({ x: 2, y: 0 });
        expect(send).toHaveBeenCalledWith('combat:setPlan', { plan: [{ kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }] });
        rt.turn.update(t => ({ ...t, plan: [{ kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }] }));
        combat.onTap({ x: 3, y: 1 });
        expect(send.calls.mostRecent().args).toEqual(['combat:setPlan', { plan: [{ kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 1 }] }] }]);
        expect(combat.simulation()?.end).toEqual({ x: 2, y: 0 });
    });

    it('ATACAR só aceita clique num oponente, com a parte do corpo escolhida', () => {
        combat.setMode('attack');
        combat.bodyPart.set('head');
        combat.onTap({ x: 5, y: 5 });
        expect(send).not.toHaveBeenCalled();
        combat.onTap({ x: 1, y: 3 });
        expect(send).toHaveBeenCalledWith('combat:setPlan', { plan: [{ kind: 'attack', targetId: 'raider', bodyPart: 'head' }] });
    });

    it('custo e AP restante seguem a config; desfazer tira o último quadrado', () => {
        rt.turn.update(t => ({ ...t, plan: [{ kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }, { kind: 'aim', x: 3, y: 0 }] }));
        expect(combat.cost()).toBe(2 * 10 + 40);
        expect(combat.remaining()).toBe(40);
        combat.undo();
        expect(send).toHaveBeenCalledWith('combat:setPlan', { plan: [{ kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }] });
    });

    it('fx:combat acumula os resultados pro dialog', () => {
        rt.dispatch('fx:combat', { kind: 'info', text: 'X' });
        expect(combat.results()).toEqual([{ kind: 'info', text: 'X' }]);
        combat.dismissResults();
        expect(combat.results()).toEqual([]);
    });
});
