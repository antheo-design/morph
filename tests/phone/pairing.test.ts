import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CODE_LASTS, Pairing, TRIES, TRIES_OF_ALL, type Answer } from '../../src/phone/pairing.js';

const wrong = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
const token = (answer: Answer): string => {
  assert.ok('token' in answer, JSON.stringify(answer));
  return answer.token;
};
const refused = (answer: Answer): string => {
  assert.ok('refused' in answer, 'this was let in');
  return answer.refused;
};

describe('phone: pairing', () => {
  it('lets a phone in that knows the code, and gives it a token to come back with', () => {
    const pairing = new Pairing();
    const code = pairing.offer();
    assert.match(code, /^\d{6}$/);
    const own = token(pairing.pair(code));
    assert.ok(own.length >= 43, 'long enough that nobody guesses it');
    assert.equal(token(pairing.again(own)), own);
  });

  it('takes a code once', () => {
    const pairing = new Pairing();
    const code = pairing.offer();
    token(pairing.pair(code));
    assert.match(refused(pairing.pair(code)), /no code/);
  });

  it('takes a code for five minutes', () => {
    let now = 1000;
    const pairing = new Pairing(() => now);
    const [first, start] = [pairing.offer(), now];
    now = start + CODE_LASTS;
    token(pairing.pair(first));
    const second = pairing.offer();
    now += CODE_LASTS + 1;
    assert.match(refused(pairing.pair(second)), /too old/);
  });

  it('gives a device five tries with a code, and not one more when it knows it then', () => {
    const pairing = new Pairing();
    const code = pairing.offer();
    for (let i = 1; i < TRIES; i++) assert.match(refused(pairing.pair(wrong(code), '192.168.1.66')), /not the code/);
    assert.match(refused(pairing.pair(wrong(code), '192.168.1.66')), /last try/);
    assert.match(refused(pairing.pair(code, '192.168.1.66')), /last try/);
    // the phone the code is for is another device, and a stranger cannot use its tries up
    token(pairing.pair(code, '192.168.1.7'));
    token(pairing.pair(pairing.offer(), '192.168.1.66'));
  });

  it('ends a code after twenty-five wrong ones from anywhere', () => {
    const pairing = new Pairing();
    const code = pairing.offer();
    for (let i = 0; i < TRIES_OF_ALL; i++) refused(pairing.pair(wrong(code), `10.0.0.${Math.floor(i / 3)}`));
    assert.match(refused(pairing.pair(code, '192.168.1.7')), /no code/);
  });

  it('knows the newest code only, and none before one is asked for', () => {
    const pairing = new Pairing();
    assert.match(refused(pairing.pair('')), /no code/);
    let [first, second] = [pairing.offer(), pairing.offer()];
    while (first === second) [first, second] = [second, pairing.offer()];
    refused(pairing.pair(first));
    token(pairing.pair(second));
    pairing.offer();
    pairing.withdraw();
    refused(pairing.pair('000000'));
  });

  it('knows no token of another run, and none after it forgot', () => {
    const [one, other] = [new Pairing(), new Pairing()];
    const own = token(one.pair(one.offer()));
    refused(other.again(own));
    refused(one.again(''));
    refused(one.again(own.slice(0, -1)));
    one.forget();
    refused(one.again(own));
  });
});
