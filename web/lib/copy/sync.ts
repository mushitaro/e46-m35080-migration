/**
 * The words of the ACW build's SYNC panel, its PRIVACY link and its first-run dialog - the
 * disclaimer, and the notice under it.
 *
 * Kept in their own file rather than in lib/copy/chrome.ts and lib/i18n.ts: all of them exist only
 * in that build, and everything they say is in one place that production never draws. The sentences
 * every ACW app of the family shares - who it is for, what goes without a sign-in - are acwCopy.ts.
 *
 * Two halves, the same split the rest of the app keeps (tsunagi-m-ux section 13):
 *   SYNC_WORDS  the instrument's words - buttons, headings, tags. Uppercase English for every
 *               reader, one word per thing.
 *   syncCopy()  prose, in the reader's language: what SYNC does, what happened, what to do next.
 */
import { ACW_COPY, type AcwText } from '@/lib/copy/acwCopy';
import { getLang, type Lang } from '@/lib/i18n';

export const SYNC_WORDS = {
  sync: 'SYNC',
  syncing: 'SYNCING',
  account: 'ACCOUNT',
  errors: 'ERRORS',
  restore: 'RESTORE',
  delete: 'DELETE',
  onDevice: 'ON THIS DEVICE',
  practice: 'PRACTICE',
  signIn: 'SIGN IN',
  privacy: 'PRIVACY',
} as const;

/** Where the preview's privacy section is. The English UI reads the English policy. */
export function privacyUrl(): string {
  return getLang() === 'ja'
    ? 'https://m3.tsunagi.app/privacy-policy#preview'
    : 'https://m3.tsunagi.app/en/privacy-policy#preview';
}

/** MESH, where MOROMI is: the link beside the one line about it (components/SyncPanel.tsx). */
export function meshUrl(): string {
  return getLang() === 'ja' ? 'https://m3.tsunagi.app/mesh' : 'https://m3.tsunagi.app/en/mesh';
}

/**
 * The first-run notice's heading: the app's name and what the build is called - ACW (AGENTS
 * Co-WORKS, operator, 2026-12-02; brand-label.mjs; the variant stays `preview`), as the manifest
 * names it. A proper noun, the same for every reader, so it is not in the language records below
 * (lib/i18n.ts keeps the app's name out of its records for the same reason).
 */
export const NOTICE_TITLE = 'E46 M35080 /// MIGRATION — ACW';

/** This app's AI features, by name, for the family's sentences (acwCopy.ts). */
const AI_FEATURES: Record<Lang, string> = { ja: 'ASSISTANT、SYNC、記録の送信', en: 'ASSISTANT, SYNC and the records' };

/** The family's sentences, about this app's AI features. */
export interface AcwSentences {
  signInToUse: string;
  lapsed: string;
  work: string;
  mesh: string;
}
export function acwSentences(): AcwSentences {
  const lang = getLang();
  const c: AcwText = ACW_COPY[lang];
  const f = AI_FEATURES[lang];
  return { signInToUse: c.signInToUse(f), lapsed: c.lapsed(f), work: c.work(f), mesh: c.mesh };
}

/** A run of words in a disclaimer line; `b` is set bold. */
type Words = string | { b: string };

const JA = {
  lead: 'この端末の記録（バックアップと、書き換え・リセット・復元のあとのイメージ）を、あなたのアカウントに保存します。別の端末でも取り出せます。',
  savedTo: (label: string) => `保存先 アカウント ${label}。このアカウントからだけ見えます。`,
  unknown: 'アカウントを確認できません。記録はこの端末に残っています。',
  checking: 'アカウントを確認しています…',
  offline: 'オフラインです。記録はこの端末に残っています。',
  signInHow: 'SIGN IN は m3 を経由してこのページに戻ります。',
  signInWait: 'SIGN IN は、オンラインで、ブリッジを切断している間に出ます。',
  pending: (n: number) => (n === 0 ? 'この端末の記録は、すべてアカウントにあります。' : `アカウントにまだ無い記録が ${n} 件あります。`),
  sent: (n: number) => `${n} 件をアカウントへ送りました。`,
  nothingToSend: '送る記録はありません。すべてアカウントにあります。',
  sendFailed: '送れませんでした。記録はこの端末に残っています。もう一度お試しください。',
  sendExpired: 'サインインしていないため、送っていません。記録はこの端末に残っています。',
  tooLarge: '大きすぎて送れない記録があります。この端末には残っています。',
  restored: 'この端末の記録に戻しました。',
  restoreExists: 'この記録はすでにこの端末にあります。',
  restoreFailed: '取り出せませんでした。もう一度お試しください。',
  restoreBadHash: 'イメージがハッシュと一致しないため、戻しませんでした。',
  deleteConfirm: (what: string) => `${what} をアカウントから削除します。この端末の記録は残ります。削除したものはアカウントから戻せません。`,
  deleteDiagConfirm: 'このエラー記録をアカウントから削除します。',
  deleted: 'アカウントから削除しました。',
  accountEmpty: 'アカウントにはまだ記録がありません。',
  errorsLead: 'エラー記録は、操作が失敗したときにアプリが自動で送ります。問題の調査にだけ使います。',
  errorsEmpty: 'エラー記録はありません。',
  waiting: (n: number) => `送信待ち ${n} 件（同じアカウントで次にサインインしているときに送ります）`,
  reauthConfirm: 'REWRITE でファイルに加えた変更のうち、SAVE EDITED で保存していないものは失われます。サインインへ進みますか？',
  privacyTitle: 'プライバシーポリシー（ACW 版）',
  /* The disclaimer, the family's shape (tsunagi-m-ux section 6): five lines, then the note that
     pressing the button accepts them. The lines are this tool's own - what it writes, and what an
     odometer is. A changed text is a new DISCLAIMER_KEY (lib/sync/previewNotice.ts). */
  disclaimer: {
    title: '免責事項',
    intro:
      '本ソフトウェア（以下「本ツール」）は、BMW E46 のメーターにある EEPROM（M35080）を読み書きする実験的なツールです。ご利用の前に、以下すべてにご同意ください。',
    lines: [
      [
        '本ツールはチップに書き込みます。書き込みや配線の誤りは、チップ・メーター・車両その他に',
        { b: '重大な損傷' },
        'を与える可能性があり、',
        { b: '元に戻せない書き込み' },
        '（走行距離は増やすことしかできません）を含みます。すべて',
        { b: '自己責任' },
        'でご利用ください。',
      ],
      [
        '本ツールは',
        { b: '現状有姿・無保証' },
        'で提供されます。作者および貢献者は、本ツールの使用または使用不能に起因するいかなる損害についても',
        { b: '一切責任を負いません' },
        '。',
      ],
      [
        '書き込む走行距離と VIN は、その車両の',
        { b: '本当の値' },
        'に限ります。走行距離を偽るためには使えません。',
        { b: '法令適合は利用者の責任' },
        'です。',
      ],
      ['書き込む前に、読み出したままのファイルを、必ず', { b: 'バックアップ' }, 'として保管してください。'],
      [
        'チップの作業は基板から外して UNO（5 V）で、メーターの確認は車両から外して机上で、',
        { b: '電源と通信が安定した環境' },
        'で行ってください。',
      ],
    ] as readonly (readonly Words[])[],
    agreeNote: '「同意して続ける」を押した場合、上記に同意したものとみなします。',
    dontShow: '今後表示しない',
    agree: '同意して続ける',
  },
  /* The notice, under the disclaimer (components/PreviewNotice.tsx). `open`, `ai` and `lead` are the
     family's (acwCopy.ts), and all of it says what the privacy policy says under #preview. `records`,
     `recordsWhen` and `alsoSent` say what THIS app sends (operator, 2026-09-24): an error record only
     when a connection, read, backup or write fails or is refused (useM35080Link's fail() and
     refuse()), and the browser type (navigator.userAgent) only in error records, never in a SYNCed
     session. Keep these in step with what lib/sync/cloud.ts and errorRecords.ts send, and with the
     policy; a change is a new NOTICE_KEY. */
  notice: {
    open: ACW_COPY.ja.open,
    limits:
      'サインインしていないときも、チップの読み出し・バックアップ・書き換えと、メーターの机上の確認（TEST）を使えます。CODING の定義と、TEST のランプ・入力の名前は、サインインすると使えます。お手元のファイルを開いて使うこともできます。',
    ai: ACW_COPY.ja.ai(AI_FEATURES.ja),
    lead: ACW_COPY.ja.sentWhenSignedIn,
    sessionsTitle: '保存したセッション',
    sessions: 'メーターの EEPROM イメージ（VIN の下 7 桁と走行距離を含む）と、バックアップ・書き換え・復元の記録',
    sessionsWhen: 'SYNC を押して保存したときに送ります。',
    recordsTitle: 'エラーの記録',
    records: '接続・読み出し・バックアップ・書き込みが失敗したとき、または安全のために止めたときの、その段階とエラーの文面（VIN の下 7 桁、走行距離、ブリッジのファームウェアの版を含む）',
    recordsWhen: '失敗したときに自動で送ります。通信できないときは端末に残し、次に送ります。',
    alsoSent: 'どちらにも、アプリの版が付きます。エラーの記録には、ブラウザの種類も付きます。',
    /* ASSISTANT (lib/assist): what the owner's AI is sent when it asks. Not to our server - through
       the relay to the service the owner connected - so it stands apart from the two lists above.
       The switch's own notice (lib/copy/assist.ts) says it at length; keep the two and the policy
       in step with what lib/assist/tools.ts and bench.ts answer. */
    assistantTitle: 'ASSISTANT（AI アシスタントとの連携）',
    assistant: 'あなたが接続した AI アシスタントが問い合わせたことへの答え：タブの状態、机上のメーターから読んだ値、CASE の記録。VIN、走行距離、EEPROM の中身は答えに入れません。',
    assistantWhen: 'ヘッダーの ACW をオンにしている間、アシスタントが問い合わせたときだけ、中継を通してそのアシスタントへ送ります。初期設定はオフで、オンにする前に内容をお知らせします。運営者のサーバーには保存しません。',
    purposeTitle: '使いみち',
    purpose: 'ご本人が別の端末で記録を開くため、そして不具合を調べてツールを直すためだけに使います。',
    whereTitle: '保存先と、見られる人',
    where: 'Cloudflare のデータベース（アジア太平洋地域）に、アカウントごとに分けて保存します。見られるのは、ご本人と運営者だけです。',
    deleteTitle: '削除',
    deleteBody: '保存したセッションとエラーの記録は、アプリの中でいつでも削除できます。まとめて削除したいときは、Discord からご連絡ください。',
    policy: '詳しくはプライバシーポリシー',
  },
};

type SyncCopy = typeof JA;

const EN: SyncCopy = {
  lead: "Keeps this device's records - backups, and the image after each rewrite, reset or restore - in your account, so another device can bring them back.",
  savedTo: (label: string) => `Saving to account ${label}. Only this account can see them.`,
  unknown: 'Cannot reach your account right now. Your records are still on this device.',
  checking: 'Checking your account…',
  offline: 'Offline. Your records are still on this device.',
  signInHow: 'SIGN IN goes through m3 and comes back to this page.',
  signInWait: 'SIGN IN is offered while online and the bridge is disconnected.',
  pending: (n: number) => (n === 0 ? 'Every record on this device is in your account.' : `${n} record(s) on this device are not in your account yet.`),
  sent: (n: number) => `Sent ${n} record(s) to your account.`,
  nothingToSend: 'Nothing to send: every record is already in your account.',
  sendFailed: 'Could not send. Your records are still on this device. Please try again.',
  sendExpired: 'Not signed in, so nothing was sent. Your records are still on this device.',
  tooLarge: 'A record is too large to send. It is still on this device.',
  restored: "Restored to this device's records.",
  restoreExists: 'This record is already on this device.',
  restoreFailed: 'Could not fetch it. Please try again.',
  restoreBadHash: 'Not restored: the image does not match its hash.',
  deleteConfirm: (what: string) => `Delete ${what} from your account? The copy on this device stays. This cannot be undone in the account.`,
  deleteDiagConfirm: 'Delete this error record from your account?',
  deleted: 'Deleted from your account.',
  accountEmpty: 'No records in your account yet.',
  errorsLead: 'Error records are sent by the app itself when an operation fails, and are used only to investigate the problem.',
  errorsEmpty: 'No error records.',
  waiting: (n: number) => `${n} waiting to send (sent the next time you are signed in with the same account)`,
  reauthConfirm: 'Changes made to the file on REWRITE and not saved with SAVE EDITED will be lost. Go to the sign-in?',
  privacyTitle: 'Privacy policy (ACW)',
  disclaimer: {
    title: 'DISCLAIMER',
    intro:
      'This software (the "Tool") is an experimental utility that reads and writes the EEPROM (M35080) of a BMW E46 instrument cluster. Before using it, you must agree to all of the following.',
    lines: [
      [
        'The Tool writes to the chip. A wrong write or wrong wiring may cause ',
        { b: 'serious damage' },
        ' to the chip, the cluster, the vehicle, and beyond, and some writes ',
        { b: 'cannot be undone' },
        ' (the mileage can only be raised). Use it entirely ',
        { b: 'at your own risk' },
        '.',
      ],
      [
        'This Tool is provided ',
        { b: 'as-is, without warranty' },
        '. The author and contributors accept ',
        { b: 'no liability whatsoever' },
        ' for any damage arising from its use or inability to be used.',
      ],
      [
        'The mileage and the VIN written must be ',
        { b: 'the true ones' },
        ' of the vehicle. The Tool is not for misstating mileage. ',
        { b: 'Legal compliance' },
        ' is the user’s responsibility.',
      ],
      ['Before writing, always keep the file exactly as it was read as a ', { b: 'backup' }, '.'],
      [
        'Work on the chip off its board, on the UNO (5 V), and check the cluster out of the car, on the bench, with ',
        { b: 'stable power and a stable connection' },
        '.',
      ],
    ],
    agreeNote: 'Clicking “Agree & Continue” is taken as your acceptance of the above.',
    dontShow: 'Don’t show again',
    agree: 'Agree & Continue',
  },
  notice: {
    open: ACW_COPY.en.open,
    limits:
      'Without a sign-in you can read, back up and rewrite a chip, and check a cluster on the bench (TEST). The CODING definitions and TEST’s lamp and input names are there once you sign in, or from files of your own.',
    ai: ACW_COPY.en.ai(AI_FEATURES.en),
    lead: ACW_COPY.en.sentWhenSignedIn,
    sessionsTitle: 'Sessions you save',
    sessions: 'the cluster EEPROM image (including the last seven characters of the VIN and the mileage) and the backup, rewrite and restore history',
    sessionsWhen: 'Sent when you press SYNC to save one.',
    recordsTitle: 'Error records',
    records: 'when a connection, read, backup or write fails, or is stopped for safety: the step and its error text (including the last seven characters of the VIN, the mileage and the bridge firmware version)',
    recordsWhen: 'Sent automatically when something fails. Without a connection they wait on the device and go next time.',
    alsoSent: 'Both carry the app version; error records also carry the browser type.',
    assistantTitle: 'ASSISTANT (your AI assistant)',
    assistant: 'answers to what the AI assistant you connected asks: the state of the tab, values read from the cluster on the bench, the CASE record. The VIN, the odometer and the contents of the EEPROM are not put in an answer.',
    assistantWhen: 'Sent to that assistant, through the relay, only while ACW in the header is on and only when it asks. It is off until you turn it on, and what it sends is shown before it turns on. It is not kept on our server.',
    purposeTitle: 'What it is for',
    purpose: 'Only for opening your records on your other devices, and for finding and fixing faults in the tool.',
    whereTitle: 'Where it is kept, and who can see it',
    where: 'In a Cloudflare database (Asia-Pacific), kept separately per account. Only you and the operator can see it.',
    deleteTitle: 'Deleting it',
    deleteBody: 'You can delete saved sessions and error records in the app at any time. To have everything deleted at once, contact us on Discord.',
    policy: 'Privacy policy, in full',
  },
};

export function syncCopy(): SyncCopy {
  return getLang() === 'ja' ? JA : EN;
}
