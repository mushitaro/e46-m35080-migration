/**
 * CASE's prose: what each step asks for, why a suggestion says what it says, what it did not check,
 * and why an entry was refused. Chrome words (HOLD, WATCH, STEADY, SUPPLY...) are in chrome.ts.
 *
 * Written by this tool, in its own words. Same rules as test.ts: EN is typed FROM JA, so a missing
 * key fails the build. One sentence, one thing; the reader's question first (tsunagi-m-ux 17).
 */

import { getLang } from '@/lib/i18n';
import type { Rule, Unverified } from '@/lib/diagnosis/assess';
import type { Refusal, Symptom, Where } from '@/lib/diagnosis/case';
import type { StepId } from '@/lib/diagnosis/playbooks';

type StepCopy = { title: string; how: string };

const STEPS_JA: Record<StepId, StepCopy> = {
  where: { title: 'どこで起きますか', how: '車に付けたときだけか、机上でも出るか。机上でも出るなら、原因はメータの中にあります。' },
  analog: { title: 'メータ自身の電圧の読みをとる', how: 'メータが自分で測っている値を一度読みます。あとの見張りと比べる基準になります。' },
  'hold-subject': { title: 'そのランプを点けたままにする', how: '症状のあるランプを命令で点け続けます。点いている間、どう見えるかを答えてください。' },
  'hold-neighbour': { title: '別のランプを点けたままにする', how: '隣のランプが安定していれば、原因はそのランプだけの回路です。' },
  'hold-all': { title: '全部のランプを点けたままにする', how: '全部が一緒にちらつくなら、電源のような共通の原因です。一つだけなら「安定」と答えてください。' },
  'cycle-subject': { title: 'その針を往復させる', how: '針を下から上まで動かして戻します。途中で止まる所、引っかかる所を見てください。' },
  'cycle-neighbour': { title: '別の針を往復させる', how: '別の針が正しく動けば、原因はその針だけです。' },
  'look-backlight': { title: '照明を見る', how: '机上では照明の入力をつないでいません（ピン未確認）。今見えている照明がどうかだけを答えてください。' },
  'watch-idle': { title: '何もせずに見張る', how: '入力とアナログの値を繰り返し読み、動いたもの・通信が途切れた回数を数えます。基板には触らないでください。' },
  'watch-provoked': { title: '叩く・揺すりながら見張る', how: '基板を指で軽く叩き、コネクタを軽く揺すります。そのときだけ動くなら、はんだやコネクタの接触です。' },
  'measure-supply': { title: '電源をテスターで測る', how: 'メータのコネクタの電源と GND の間の電圧を測ります。症状が出ている間の値が要ります。' },
};

const STEPS_EN: typeof STEPS_JA = {
  where: { title: 'Where does it happen', how: 'Only in the car, or on the bench too? If it shows on the bench, the cause is inside the cluster.' },
  analog: { title: "Read the cluster's own voltages", how: 'One read of what the cluster measures itself. It is the baseline the watches are held against.' },
  'hold-subject': { title: 'Hold that lamp on', how: 'The lamp with the symptom is kept on by command. Say how it looks while it is lit.' },
  'hold-neighbour': { title: 'Hold a different lamp on', how: "If its neighbour is steady, the cause is in that one lamp's own circuit." },
  'hold-all': { title: 'Hold every lamp on', how: 'If they all flicker together, the cause is shared - the supply, for one. If only one does, answer STEADY.' },
  'cycle-subject': { title: 'Sweep that needle', how: 'The needle goes from the bottom to the top and back. Watch for a place where it stops or catches.' },
  'cycle-neighbour': { title: 'Sweep a different needle', how: 'If another needle sweeps cleanly, the cause is that one needle.' },
  'look-backlight': { title: 'Look at the illumination', how: 'The illumination input is not wired on this bench (its pin is unverified). Say only how the illumination you can see looks.' },
  'watch-idle': { title: 'Watch, hands off', how: 'The inputs and the analogue values are read over and over; what moved and how often the line dropped out are counted. Do not touch the board.' },
  'watch-provoked': { title: 'Watch while tapping and flexing', how: 'Tap the board lightly with a finger and flex the plug gently. If it only moves then, it is a joint: solder or the connector.' },
  'measure-supply': { title: 'Measure the supply with a meter', how: "The voltage between the cluster connector's supply and ground pins. The value while the symptom shows is the one that counts." },
};

const RULES_JA: Record<Rule, string> = {
  'cable-silent': '送った電文がケーブルに戻ってきていません。メータには何も届いていないので、メータのことはまだ何も分かりません。',
  'cluster-silent': 'ケーブルは線を動かしていますが、メータが一度も答えていません。基板より先に、机上の配線を確かめます。',
  'supply-moves': '何も触っていないのに、メータが測る電圧や入力が動いています。共通の原因で、まず電源です。',
  'joint-under-provocation': '触らなければ安定し、叩く・揺すると動きます。部品ではなく接触（はんだ、コネクタ）です。',
  'drops-out': '通信が途中で途切れ、また戻ります。メータが再起動しています。',
  'all-outputs-unsteady': '複数のものが一緒に不安定です。共通の原因で、まず電源です。',
  'one-lamp': 'そのランプだけが不安定で、隣は安定しています。そのランプの回路です。',
  'one-needle': 'その針だけが引っかかり、別の針は正しく動きます。その針の駆動部です。',
  'wrong-output': '命令したものと違うものが反応しました。出力を振り分ける側です。',
  'backlight-alone': '照明だけが不安定で、ほかは安定しています。',
  'fine-on-bench': '机上では、命令で動かしても安定しています。車側の入力（センサ、配線、相手のユニット）を疑います。',
};

const RULES_EN: typeof RULES_JA = {
  'cable-silent': 'Our own telegram did not come back to the cable. Nothing reached the cluster, so nothing is known about it yet.',
  'cluster-silent': 'The cable drives the line, and the cluster never answered. Check the bench wiring before anything on the board.',
  'supply-moves': 'With nothing touched, the voltages the cluster measures or its inputs moved. A shared cause - the supply first.',
  'joint-under-provocation': 'Steady when left alone, moving when tapped or flexed. A joint (solder, the connector), not a part.',
  'drops-out': 'The link drops out and comes back. The cluster is restarting.',
  'all-outputs-unsteady': 'Several things are unsteady together. A shared cause - the supply first.',
  'one-lamp': "Only that lamp is unsteady; its neighbour is steady. That lamp's own circuit.",
  'one-needle': "Only that needle catches; another sweeps cleanly. That needle's own movement.",
  'wrong-output': 'Something other than what was commanded answered. Whatever addresses the outputs.',
  'backlight-alone': 'Only the illumination is unsteady; everything else is steady.',
  'fine-on-bench': "On the bench it is steady when driven by command. Suspect the car's side: a sender, a wire, another unit.",
};

const UNVERIFIED_JA: Record<Unverified, string> = {
  'supply-not-measured': '電源の電圧をテスターで測っていない',
  'analog-byte-unidentified': 'アナログのどのバイトが電源かは、実機で確かめていない',
  'analog-not-available': 'このバリアントではメータ自身の電圧の読みがとれない',
  'not-provoked': '叩く・揺するを試していない',
  'no-neighbour-checked': '隣のものと比べていない',
  'reset-cause': '再起動の原因が電源か、プロセッサ側かは分けていない',
  'car-not-checked': '車に付けた状態では確かめていない',
  'input-not-driven': '机上では入力を外から与えていない（命令で出力を動かしただけ）',
  'illumination-not-wired': '照明の入力は机上でつないでいない（ピン未確認）',
  'pinout-unverified': 'メータのコネクタのピン番号は実物で確かめていない',
  'other-cable-not-tried': '別のケーブル・別のポートで試していない',
  practice: 'PRACTICE（模擬のメータ）での結果で、実物ではない',
};

const UNVERIFIED_EN: typeof UNVERIFIED_JA = {
  'supply-not-measured': 'the supply voltage was not measured with a meter',
  'analog-byte-unidentified': 'which analogue byte is the supply has not been confirmed on a real cluster',
  'analog-not-available': "this variant gives no read of the cluster's own voltages",
  'not-provoked': 'tapping and flexing were not tried',
  'no-neighbour-checked': 'it was not compared with a neighbour',
  'reset-cause': 'whether the restart comes from the supply or the processor was not told apart',
  'car-not-checked': 'it was not checked in the car',
  'input-not-driven': 'no input was applied from outside on the bench (outputs were driven by command only)',
  'illumination-not-wired': 'the illumination input is not wired on the bench (its pin is unverified)',
  'pinout-unverified': "the cluster connector's pin numbers have not been checked on a real one",
  'other-cable-not-tried': 'another cable or port was not tried',
  practice: 'this is PRACTICE (a simulated cluster), not a real one',
};

const JA = {
  lead: '症状から、基板のどの部分かを絞ります。メータを見る・叩く・測るのは人で、道具は読む・動かす・記録します。',
  symptom: {
    'warning-lamp': '警告灯のちらつき',
    backlight: '照明のちらつき',
    needle: '針の不具合',
    restart: '再起動・無反応',
  } satisfies Record<Symptom, string>,
  where: {
    car: '車でだけ',
    bench: '机上でだけ',
    both: '車でも机上でも',
    unknown: 'まだ分からない',
  } satisfies Record<Where, string>,
  wordsHint: '症状を一言で（例：寒い朝に ABS のランプがちらつく）',
  subjectLamp: 'どのランプ',
  subjectNeedle: 'どの針',
  steps: STEPS_JA,
  rule: RULES_JA,
  unverified: UNVERIFIED_JA,
  needsSession: 'CONNECT の後に',
  needsBench: 'CHECKS で ON THE BENCH を確かめた後に',
  practiceLook: (word: string) => `PRACTICE：実物ならこう見えます → ${word}`,
  askLook: 'どう見えましたか',
  conditionsHint: 'そのとき、何をしていましたか',
  noSuggestion: 'まだ絞れません。手順を進めてください。',
  suggestionNote: '提案です。所見として残すのは人です。',
  refused: {
    closed: 'この記録は閉じています。',
    'empty-text': '文が空です。',
    'no-evidence': '根拠がありません。読み取り・見た結果・測定のどれかを選んでください。',
    'evidence-unknown': '根拠に選んだ項目が見つかりません。',
    'evidence-not-evidence': '根拠にできるのは、読み取り・見た結果・測定・答えだけです。',
    'no-unverified': '確かめていないことを一つ以上書いてください。',
    'bad-block': '場所の名前が違います。',
    'bad-value': '値が違います。',
    'unknown-step': 'その手順は計画にありません。',
    'unknown-entry': '指している項目が見つかりません。',
  } satisfies Record<Refusal, string>,
  storeFailed: 'この端末に保存できませんでした。記録は画面を閉じるまで残ります。',
  localOnly: 'この端末の中だけに保存します。運営者のサーバーには送りません。ASSISTANT をオンにしている間は、あなたの AI が問い合わせたときに読みます。',
  aiStarted: (what: string) => `AI：${what}`,
};

const EN: typeof JA = {
  lead: 'From a symptom to the part of the board. A person looks, taps and measures; the tool reads, drives and keeps the record.',
  symptom: {
    'warning-lamp': 'A warning lamp flickers',
    backlight: 'The illumination flickers',
    needle: 'A needle misbehaves',
    restart: 'It restarts, or does not respond',
  },
  where: {
    car: 'Only in the car',
    bench: 'Only on the bench',
    both: 'In the car and on the bench',
    unknown: 'Not known yet',
  },
  wordsHint: 'The symptom in a few words (e.g. the ABS lamp flickers on cold mornings)',
  subjectLamp: 'Which lamp',
  subjectNeedle: 'Which needle',
  steps: STEPS_EN,
  rule: RULES_EN,
  unverified: UNVERIFIED_EN,
  needsSession: 'after CONNECT',
  needsBench: 'after ON THE BENCH is confirmed in CHECKS',
  practiceLook: (word: string) => `PRACTICE: on a real one you would see → ${word}`,
  askLook: 'How did it look',
  conditionsHint: 'What were you doing at the time',
  noSuggestion: 'Not narrowed down yet. Carry on with the steps.',
  suggestionNote: 'A suggestion. A person keeps it as a finding, or does not.',
  refused: {
    closed: 'This case is closed.',
    'empty-text': 'The text is empty.',
    'no-evidence': 'No evidence. Pick a read, something seen or a measurement.',
    'evidence-unknown': 'An entry picked as evidence is not in this case.',
    'evidence-not-evidence': 'Only a read, something seen, a measurement or an answer can be evidence.',
    'no-unverified': 'Write at least one thing that was not checked.',
    'bad-block': 'That is not a block.',
    'bad-value': 'That value is not allowed.',
    'unknown-step': 'That step is not in the plan.',
    'unknown-entry': 'The entry it points at is not in this case.',
  },
  storeFailed: 'Could not save on this device. The case stays until this page is closed.',
  localOnly: 'Kept on this device only, and not sent to our server. While ASSISTANT is on, your AI reads it when it asks.',
  aiStarted: (what: string) => `AI: ${what}`,
};

export function dc(): typeof JA {
  return getLang() === 'ja' ? JA : EN;
}
