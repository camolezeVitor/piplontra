import { inWeaponRange, planCost, requiredFor, resolveAttack } from './combat';
import * as combat from './combat-turn';
import { createCombatConfig, createDefaultSpecial, createMapObject } from './models';
import * as rules from './rules';
import { makeState, master, pa, player, userA, userB } from './testing/fixtures';

describe('combat (motor)', () => {
    const special = createDefaultSpecial();

    it('inWeaponRange segue a forma da arma', () => {
        expect(inWeaponRange('rifle', 5, { x: 0, y: 0 }, { x: 0, y: 4 })).toBe(true);
        expect(inWeaponRange('rifle', 5, { x: 0, y: 0 }, { x: 1, y: 4 })).toBe(false);
        expect(inWeaponRange('melee', 3, { x: 0, y: 0 }, { x: 1, y: 1 })).toBe(true);
        expect(inWeaponRange('melee', 3, { x: 0, y: 0 }, { x: 2, y: 0 })).toBe(false);
        expect(inWeaponRange('pistol', 2, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(false);
    });
    it('planCost cobra o movimento por quadrado', () => {
        const plan = [{ kind: 'move' as const, path: [{ x: 1, y: 0 }, { x: 2, y: 0 }] }, { kind: 'attack' as const, targetId: 'e', bodyPart: 'body' as const }];
        expect(planCost(plan, createCombatConfig())).toBe(2 * 10 + 50);
    });
    it('necessário = dificuldade da parte do corpo − (PER − 5)', () => {
        expect(requiredFor('shoot', special, 'head')).toBe(16);
        expect(requiredFor('shoot', { ...special, perception: 8 }, 'body')).toBe(7);
        expect(requiredFor('hit', { ...special, strength: 7 }, 'head')).toBe(8);
    });
    it('resolveAttack: acerto aplica o multiplicador da região; 20 dobra; 1 erra sempre', () => {
        expect(resolveAttack({ action: 'shoot', d20: 17, special, bodyPart: 'head', baseDamage: 10 })).toMatchObject({ outcome: 'hit', damage: 12, critical: null });
        expect(resolveAttack({ action: 'shoot', d20: 9, special, bodyPart: 'body', baseDamage: 10 })).toMatchObject({ outcome: 'miss', damage: 0 });
        expect(resolveAttack({ action: 'shoot', d20: 20, special, bodyPart: 'leg', baseDamage: 10 })).toMatchObject({ outcome: 'hit', damage: 20, critical: 'success' });
        expect(resolveAttack({ action: 'hit', d20: 1, special: { ...special, strength: 10 }, bodyPart: 'body', baseDamage: 10 })).toMatchObject({ outcome: 'miss', critical: 'failure' });
        expect(() => resolveAttack({ action: 'shoot', d20: 21, special, bodyPart: 'body', baseDamage: 1 })).toThrow('D20 DEVE SER');
    });
});

describe('combat (turno planejado)', () => {
    /** Ana (pistola 10mm, alcance 5, 3 balas) em (0,0); Bia em (9,9); um Raider em (3,0) com 30 HP. */
    const arena = () => {
        const s = makeState({
            players: [
                player({ equippedWeaponId: 'i-pistol', inventory: [{ itemId: 'i-pistol', quantity: 1 }, { itemId: 'i-10mm', quantity: 3 }] }),
                player({ id: 'p-b', label: 'Bia', userId: 'u-b' }),
            ],
        });
        s.items.find(i => i.id === 'i-pistol')!.range = 5;
        s.items.find(i => i.id === 'i-pistol')!.weaponType = 'pistol';
        s.map.objects = [
            createMapObject({ id: 'tok-a', type: 'player', playerId: 'p-a', x: 0, y: 0 }),
            createMapObject({ id: 'tok-b', type: 'player', playerId: 'p-b', x: 9, y: 9 }),
            createMapObject({ id: 'raider', type: 'enemy', label: 'Raider', x: 3, y: 0, hp: 30, maxHp: 30, attackDamage: 8, attackRange: 1, attackType: 'melee', loot: [{ itemId: 'i-can', quantity: 2 }] }),
        ];
        rules.setTurn(s, 'p-a');
        return s;
    };
    const tok = (s: ReturnType<typeof arena>, id: string) => s.map.objects.find(o => o.id === id);

    it('turnOrder: jogadores ativos no mapa e depois os inimigos visíveis', () => {
        const s = arena();
        expect(rules.turnOrder(s).map(a => a.id)).toEqual(['p-a', 'p-b', 'raider']);
        tok(s, 'raider')!.hidden = true;
        expect(rules.turnOrder(s).map(a => a.id)).toEqual(['p-a', 'p-b']);
    });
    it('a vez passa pro inimigo depois dos jogadores, com o AP padrão de inimigo', () => {
        const s = arena();
        rules.nextTurn(s);
        rules.nextTurn(s);
        expect(s.turn).toMatchObject({ playerId: null, enemyId: 'raider', ap: 100, round: 1 });
        rules.nextTurn(s);
        expect(s.turn).toMatchObject({ playerId: 'p-a', round: 2 });
    });
    it('começar o turno enche o AP do jogador', () => {
        const s = arena();
        pa(s).ap = 3;
        rules.setTurn(s, 'p-a');
        expect(pa(s).ap).toBe(pa(s).maxAp);
        expect(s.turn.ap).toBe(pa(s).maxAp);
    });

    it('setPlan valida caminho, alcance, AP e dono', () => {
        const s = arena();
        expect(() => combat.setPlan(s, userA(), [{ kind: 'move', path: [{ x: 2, y: 0 }] }])).toThrow('QUADRADO A QUADRADO');
        expect(() => combat.setPlan(s, userA(), [{ kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }] }])).toThrow('QUADRADO OCUPADO.');
        expect(() => combat.setPlan(s, userA(), [{ kind: 'attack', targetId: 'tok-b', bodyPart: 'body' }])).toThrow('ALVO INVÁLIDO.');
        expect(() => combat.setPlan(s, userB(), [])).toThrow('NÃO É O SEU TURNO.');
        tok(s, 'raider')!.x = 8;
        expect(() => combat.setPlan(s, userA(), [{ kind: 'attack', targetId: 'raider', bodyPart: 'body' }])).toThrow('ALVO FORA DO ALCANCE.');
        // andando 3 pra direita o Raider (8,0) entra no alcance 5
        const walk = { kind: 'move', path: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }] };
        combat.setPlan(s, userA(), [walk, { kind: 'attack', targetId: 'raider', bodyPart: 'body' }]);
        expect(s.turn.plan).toHaveLength(2);
        expect(() => combat.setPlan(s, userA(), [walk, { kind: 'attack', targetId: 'raider', bodyPart: 'body' }, { kind: 'attack', targetId: 'raider', bodyPart: 'body' }]))
            .toThrow('AP INSUFICIENTE.');
    });

    it('executar: anda, para no ataque esperando o D20 de quem ataca, resolve e passa a vez', () => {
        const s = arena();
        combat.setPlan(s, userA(), [{ kind: 'move', path: [{ x: 1, y: 0 }] }, { kind: 'attack', targetId: 'raider', bodyPart: 'head' }]);
        expect(combat.execute(s, userA())).toEqual([]);
        expect(tok(s, 'tok-a')).toMatchObject({ x: 1, y: 0 });
        expect(s.turn.pending).toMatchObject({ targetTokenId: 'raider', rollerUserId: 'u-a', required: 16, baseDamage: 18 });
        expect(pa(s).ap).toBe(100 - 10 - 50);
        expect(pa(s).inventory.find(e => e.itemId === 'i-10mm')?.quantity).toBe(2);
        expect(() => combat.roll(s, userB(), 18)).toThrow('NÃO É VOCÊ QUEM ROLA.');

        const events = combat.roll(s, userA(), 18);
        expect(events).toEqual([expect.objectContaining({ kind: 'attack', outcome: 'hit', damage: 21.6, d20: 18, required: 16 })]);
        expect(tok(s, 'raider')?.hp).toBeCloseTo(8.4);
        expect(s.turn).toMatchObject({ playerId: 'p-b', pending: null, queue: [] });
    });
    it('matar o inimigo tira ele do mapa e larga o loot', () => {
        const s = arena();
        tok(s, 'raider')!.x = 1;
        tok(s, 'raider')!.hp = 5;
        combat.setPlan(s, userA(), [{ kind: 'attack', targetId: 'raider', bodyPart: 'body' }]);
        combat.execute(s, userA());
        expect(combat.roll(s, master(), 20)[0]).toMatchObject({ outcome: 'hit', killed: true });
        expect(tok(s, 'raider')).toBeUndefined();
        expect(s.loot.map(l => l.itemId)).toEqual(['i-can']);
    });
    it('executar com plano vazio só passa a vez', () => {
        const s = arena();
        combat.execute(s, userA());
        expect(s.turn.playerId).toBe('p-b');
    });
    it('sem munição o ataque não acontece', () => {
        const s = arena();
        tok(s, 'raider')!.x = 1;
        pa(s).inventory = [{ itemId: 'i-pistol', quantity: 1 }];
        combat.setPlan(s, userA(), [{ kind: 'attack', targetId: 'raider', bodyPart: 'body' }]);
        expect(combat.execute(s, userA())).toEqual([{ kind: 'info', text: 'Ana: SEM MUNIÇÃO.' }]);
        expect(s.turn.pending).toBeNull();
    });

    it('mirar: o inimigo que entra no quadrado toma o tiro na hora, com o multiplicador, e a mira some', () => {
        const s = arena();
        combat.setPlan(s, userA(), [{ kind: 'aim', x: 2, y: 0 }]);
        combat.execute(s, userA());
        expect(s.turn.overwatch).toEqual([expect.objectContaining({ tokenId: 'tok-a', x: 2, y: 0 })]);
        rules.setEnemyTurn(s, 'raider');
        combat.setPlan(s, master(), [{ kind: 'move', path: [{ x: 2, y: 0 }, { x: 1, y: 0 }] }, { kind: 'attack', targetId: 'tok-a', bodyPart: 'body' }]);
        const events = combat.execute(s, master());
        expect(events).toEqual([expect.objectContaining({ kind: 'overwatch', attackerLabel: 'Ana', targetLabel: 'Raider', damage: 27, multiplier: 1.5 })]);
        expect(tok(s, 'raider')?.hp).toBe(3);
        expect(s.turn.overwatch).toEqual([]);
        // o Raider continua e ataca a Ana; quem rola é o Mestre
        expect(s.turn.pending).toMatchObject({ rollerUserId: null, action: 'hit', baseDamage: 8 });
        combat.roll(s, master(), 15);
        expect(pa(s).hp).toBe(92);
    });
    it('a mira expira no começo do próximo turno de quem mirou', () => {
        const s = arena();
        combat.setPlan(s, userA(), [{ kind: 'aim', x: 2, y: 0 }]);
        combat.execute(s, userA());
        rules.setTurn(s, 'p-a');
        expect(s.turn.overwatch).toEqual([]);
    });
    it('o AP do jogador vem da ficha dele, não do turno (turno antigo sem `ap` não trava)', () => {
        const s = arena();
        s.turn.ap = 0; // turno salvo antes do campo existir
        combat.setPlan(s, userA(), [{ kind: 'move', path: [{ x: 0, y: 1 }, { x: 0, y: 2 }] }]);
        expect(s.turn.plan).toHaveLength(1);
        pa(s).ap = 15; // o Mestre tirou AP no meio do turno
        expect(() => combat.setPlan(s, userA(), [{ kind: 'move', path: [{ x: 0, y: 1 }, { x: 0, y: 2 }] }])).toThrow('AP INSUFICIENTE.');
    });
    it('setConfig muda custos e recusa valor negativo', () => {
        const s = arena();
        combat.setConfig(s, { costs: { move: 5 } as never });
        expect(s.combat.costs).toMatchObject({ move: 5, attack: 50 });
        expect(() => combat.setConfig(s, { aimMultiplier: -1 })).toThrow('VALOR INVÁLIDO.');
    });
});
