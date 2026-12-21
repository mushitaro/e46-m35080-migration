/**
 * ASSISTANT's words: the header's AI switch, what turning it on sends, and the line that says what
 * the assistant just did.
 *
 * The notice (`consent`) is the family's five items (tsunagi-m-chrome section 2): what is sent, the
 * route, where it arrives, what the assistant can do, what it cannot. Each says, shorter, what the
 * privacy policy says for this app under #preview ("assistant link"); a change to what the tools
 * answer (lib/assist/tools.ts, bench.ts) changes these and the policy together.
 *
 * ASSISTANT, AI and the tool names are the same for every reader; the prose is in the reader's
 * language.
 */

import { getLang, type Lang } from '@/lib/i18n';
import type { BridgeState, BridgeWhy } from '@/lib/assist/bridgeClient';

export const ASSIST_WORDS = {
  name: 'ASSISTANT',
  ai: 'AI',
  switchHere: 'SWITCH HERE',
} as const;

type AssistCopy = {
  state: Record<BridgeState, string>;
  why: Record<Exclude<BridgeWhy, null>, string>;
  retryIn: (s: number) => string;
  heldBy: (device: string) => string;
  pressOn: string;
  pressOff: string;
  needsNotice: string;
  needsSignIn: string;
  needsUnknown: string;
  where: string;
  calls: (n: number) => string;
  refusedCatalog: (reason: string) => string;
  consent: { title: string; lead: string; items: { title: string; body: string }[]; off: string; turnOn: string };
  /** The control panel's notice line, after a call: what the assistant did, in a few words. */
  did: (what: string) => string;
  refused: (tool: string) => string;
  driving: string;
  what: Record<string, string>;
};

const JA: AssistCopy = {
  state: {
    off: 'オフ',
    connecting: 'つないでいます',
    live: 'アシスタントが届いています',
    retrying: 'つなぎ直しています',
    held: '別の端末が使用中',
    offline: 'オフライン',
    stopped: '止まっています',
  },
  why: {
    'signed-out': 'サインインしていません。',
    notice: '初回のお知らせにまだ答えていません。',
    'no-relay': 'この版には、アシスタントの中継が設定されていません。',
    'gate-unknown': 'サインインを確かめられません。',
    'ticket-refused': 'つなぐ許可が出ませんでした。',
    'no-network': 'ネットワークに届きません。',
    socket: '接続を開けませんでした。',
    closed: '接続が切れました。',
    'no-pong': '中継から返事がありません。',
    held: '別の端末のタブがアシスタントを持っています。その端末が静かになると、こちらに来ます。',
    'held-same-device': 'この端末の別のタブがアシスタントを持っています。',
  },
  retryIn: (s) => `${s} 秒後にもう一度つなぎます。`,
  heldBy: (device) => `使用中の端末：${device}`,
  pressOn: '押すとオンにします（送る内容を先にお知らせします）。',
  pressOff: '押すとオフにします。',
  needsNotice: '初回のお知らせに答えると使えます。',
  needsSignIn: 'サインインすると使えます。',
  needsUnknown: 'サインインを確かめられないため、今は使えません。',
  where: 'オンとオフは、ヘッダーの AI で切り替えます。',
  calls: (n) => `答えた問い合わせ ${n} 件`,
  refusedCatalog: (reason) => `中継が道具の一覧を受け取りませんでした：${reason}`,
  consent: {
    title: 'ASSISTANT をオンにする',
    lead: 'あなたが接続した AI アシスタント（claude.ai など）が、このタブに問い合わせられるようになります。',
    items: [
      {
        title: '送るもの',
        body: 'アシスタントが問い合わせたときだけ：タブの状態、メータから読んだ識別情報・故障メモリ・入力・アナログ値、CASE の記録（メモを含む）。VIN・走行距離・EEPROM の中身は入れません。',
      },
      {
        title: '経路',
        body: 'TSUNAGI///Matrix の中継を通ります。中継は、問い合わせも答えも保存しません。保存するのは道具の一覧と手順の文面だけです。端末を見分ける無作為な番号も伝えます。',
      },
      {
        title: '届く先',
        body: 'あなたが接続したサービス（claude.ai など）に届き、そのサービスの規約に従って扱われます。',
      },
      {
        title: 'できること',
        body: '読む、CASE に記録する、TEST の画面を切り替える。ランプと針を動かすのは、あなたが画面で ON THE BENCH を確かめ、読み返しに「いいよ」と言った後だけです。止めるのはいつでも。',
      },
      {
        title: 'できないこと',
        body: 'チップへの書き込み、ケーブルの接続と許可、ON THE BENCH の確認、ファイルの保存。これらは、あなたが画面で行います。',
      },
    ],
    off: 'いつでもヘッダーの AI でオフにできます。',
    turnOn: 'オンにする',
  },
  did: (what) => `AI：${what}`,
  refused: (tool) => `AI の頼みを断りました（${tool}）。`,
  driving: 'AI が動かしています。止めるときは STOP。',
  what: {
    migration_status: '状態を読みました',
    migration_capabilities: 'できることを読みました',
    migration_read: 'メータを読みました',
    migration_watch: '見張りました',
    migration_case: 'CASE を読みました',
    migration_stop: '止めました',
    migration_case_open: 'CASE を開きました',
    migration_plan: '計画を置きました',
    migration_mark: '手順に印を付けました',
    migration_note: 'メモを書きました',
    migration_observe: '見た結果を記録しました',
    migration_measure: '測った値を記録しました',
    migration_finding: '所見を記録しました',
    migration_drive: '動かしました',
    migration_display: '画面を切り替えました',
  },
};

const EN: AssistCopy = {
  state: {
    off: 'off',
    connecting: 'connecting',
    live: 'the assistant can reach this tab',
    retrying: 'reconnecting',
    held: 'another device has it',
    offline: 'offline',
    stopped: 'stopped',
  },
  why: {
    'signed-out': 'Not signed in.',
    notice: 'The first-run notice is not answered yet.',
    'no-relay': 'This build has no assistant relay configured.',
    'gate-unknown': 'The sign-in could not be checked.',
    'ticket-refused': 'Permission to connect was refused.',
    'no-network': 'The network cannot be reached.',
    socket: 'The connection could not be opened.',
    closed: 'The connection closed.',
    'no-pong': 'The relay stopped answering.',
    held: 'A tab on another device has the assistant. It comes here when that one goes quiet.',
    'held-same-device': 'Another tab on this device has the assistant.',
  },
  retryIn: (s) => `Trying again in ${s} s.`,
  heldBy: (device) => `Held by: ${device}`,
  pressOn: 'Press to turn it on (what it sends is shown first).',
  pressOff: 'Press to turn it off.',
  needsNotice: 'Answer the first-run notice to use it.',
  needsSignIn: 'Sign in to use it.',
  needsUnknown: 'The sign-in cannot be checked, so it cannot be used now.',
  where: 'It is switched on and off with AI in the header.',
  calls: (n) => `${n} request(s) answered`,
  refusedCatalog: (reason) => `The relay did not take the tool list: ${reason}`,
  consent: {
    title: 'Turn ASSISTANT on',
    lead: 'The AI assistant you connected (claude.ai and others) will be able to ask this tab questions.',
    items: [
      {
        title: 'What is sent',
        body: 'Only when the assistant asks: the state of the tab; the identity, fault memory, inputs and analogue values read from the cluster; the CASE record, notes included. Never the VIN, the odometer or the contents of the EEPROM.',
      },
      {
        title: 'The route',
        body: 'Through the TSUNAGI///Matrix relay, which keeps no question and no answer: only the list of tools and the procedure text. It is also told a random number that tells this device apart.',
      },
      {
        title: 'Where it arrives',
        body: 'The service you connected (claude.ai and others), under that service’s own terms.',
      },
      {
        title: 'What it can do',
        body: 'Read, write to the CASE record, switch the TEST screen. It lights lamps and sweeps needles only after you confirm ON THE BENCH on the screen and say yes to its read-back. Stopping is always possible.',
      },
      {
        title: 'What it cannot do',
        body: 'Write the chip, connect or permit a cable, confirm ON THE BENCH, or save a file. You do those on the screen.',
      },
    ],
    off: 'You can turn it off at any time with AI in the header.',
    turnOn: 'Turn on',
  },
  did: (what) => `AI: ${what}`,
  refused: (tool) => `A request from the AI was refused (${tool}).`,
  driving: 'The AI is driving the cluster. STOP ends it.',
  what: {
    migration_status: 'read the state',
    migration_capabilities: 'read what can be done',
    migration_read: 'read the cluster',
    migration_watch: 'watched',
    migration_case: 'read the case',
    migration_stop: 'stopped',
    migration_case_open: 'opened a case',
    migration_plan: 'set the plan',
    migration_mark: 'marked a step',
    migration_note: 'wrote a note',
    migration_observe: 'recorded what was seen',
    migration_measure: 'recorded a measurement',
    migration_finding: 'recorded a finding',
    migration_drive: 'drove the cluster',
    migration_display: 'switched the screen',
  },
};

const COPY: Record<Lang, AssistCopy> = { ja: JA, en: EN };

export const assistCopy = (): AssistCopy => COPY[getLang()];

/** The copy for a given language, for the tests. */
export const assistCopyFor = (lang: Lang): AssistCopy => COPY[lang];
