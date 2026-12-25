// EVERY WORD A PERSON READS THAT THE CONTRACT DOES NOT ALREADY OWN. The status words and their meanings
// live in contract.mjs (`wordsFor`, `meaningFor`); the receipt lines, the sheet's labels and the
// button come from design section 2. The owner's name and the app's name are passed in by the host,
// never written here. An app may replace any string through `words.text`.
import { CEILINGS, meaningFor, wordsFor } from '../contract.mjs'

export interface Words {
  /** A short id for the app. It names the draft on the phone, so it may not contain ":". */
  app: string
  /** The owner's first name, as the receipt says it ("Alex"). */
  owner: string
  /** Replaces any string below. */
  text?: Partial<Strings>
}

export interface Strings {
  entry: string
  reportProblem: string
  signedOut: string
  signedOutMine: string
  sheetTitle: string
  close: string
  kindLegend: string
  kindChange: string
  kindBroken: string
  kindFeedback: string
  brokenHappened: string
  brokenExpected: string
  brokenSteps: string
  optional: string
  sayItLegend: string
  sayItLabel: string
  sayItPlaceholder: string
  /** The one box's placeholder when the kind is "Something is broken": it asks what the three questions used to. */
  sayItPlaceholderBroken: string
  sayItPlaceholderFeedback: string
  showItLegend: string
  addImages: string
  addVideo: string
  takeScreenshot: string
  remove: string
  withLegend: string
  goesTo: (owner: string) => string
  includes: (parts: string[]) => string
  /** The part of the line that is always sent: where the person was. */
  screenName: string
  alwaysSent: (screen: string, route: string) => string
  diagAppVersion: string
  diagAt: string
  diagScreen: string
  diagDevice: string
  include: (what: string) => string
  send: string
  sendHint: string
  sending: string
  /** The sheet after Send, while the report is still on the phone: its title and the line under it. */
  sendingTitle: string
  sendingLine: string
  /** The same sheet once the report has arrived. */
  gotItTitle: string
  gotItLine: string
  onMacTitle: string
  /** The same sheet when the report was refused; the reason and Try again are under it. */
  notSentTitle: string
  openMine: string
  retry: string
  discard: string
  done: string
  restored: string
  appendLabel: string
  appendSend: string
  appended: string
  mineTitle: string
  /** The heading over `mineEmpty` when nothing was ever sent, and the one button under it, which opens the sheet. */
  mineEmptyTitle: string
  mineEmpty: string
  mineEmptyAction: string
  back: string
  /** The microphone's name while idle. The key keeps its old name; a tap starts it, and holding works too. */
  holdToTalk: string
  stopTalking: string
  micDenied: string
  voiceUnavailable: string
  loading: string
  voiceNotesLabel: string
  attachmentsLabel: string
  voiceNote: (n: number, length: string) => string
  voiceNoteKept: (n: number) => string
  voiceNoteRemoved: string
  /** Under a voice note while the host's `hear` is working on it. */
  hearingIt: string
  /** Under a voice note nothing could be heard in, or whose transcriber could not be reached. */
  heardLater: string
  attachmentRemoved: (name: string) => string
  waitingToSend: string
  sentWord: string
  didNotSend: (reason: string) => string
  attachmentsSending: (sent: number, total: number) => string
  attachmentsAllSent: string
  attachmentFailed: string
  upToImages: (n: number) => string
  oneVideoOnly: string
  notPicture: (name: string) => string
  notVideo: (name: string) => string
  /** A file of a kind the app cannot take (a picture or video format outside the accepted list). */
  notAccepted: (name: string) => string
  overSize: (name: string, mb: number) => string
  videoTooLong: (name: string, seconds: number) => string
  videoUnreadable: (name: string) => string
  voiceTooLong: string
  voiceTotalLimit: string
  screenshotFailed: string
  couldNotOpen: string
  couldNotLoadMine: string
  updating: string
  offlineShowingSaved: string
  addFailed: string
  overLimit: string
  stepLabel: string
  /** On a row in My suggestions that moved since the person last opened it. */
  newMark: string
  /** Read by a screen reader on the entry when a suggestion has moved (the dot itself is decoration). */
  entryMoved: string
  /** The one toast per open. `words` is the status's own word (wordsFor); `note` is the not-now reason, when there is one. */
  movedToast: (words: string, note?: string) => string
  /** The link to the issue a report became (on the detail screen). */
  issueLink: (n: number) => string
  /** A row's meaning line when the status's own words do not name the issue ("Closed as completed, issue #6"), so each card
   *  says its number once, inside it. */
  withIssue: (meaning: string, n: number) => string
  /** The button under My suggestions that draws the next page, with how many it adds. */
  showMore: (n: number) => string
  /** The one tap from the open list to the fixed and closed ones, and back, each with its count. */
  closedToggle: (n: number) => string
  openToggle: (n: number) => string
  /** My suggestions when nothing is still open, or nothing is closed yet. */
  mineNoneOpen: string
  mineNoneClosed: string
  /** The accessible name of the list of context, each row a tick box. */
  contextLegend: string
  /** The app's own note, shown under the what-goes list (or the one line) and before Send, never instead of it: what
   *  only the app can say about where a report goes and what it carries. Empty shows nothing. */
  destinationNote: string
  /** The one line above Send that says where a suggestion files, before its privacy word ("Files an issue on acme/notes"). */
  filesOn: (repo: string) => string
  /** The privacy word after it for a private repo. */
  privateShort: string
  /** The same for a public repo, in the danger colour and never folded: the one fact that must not be missed. */
  publicShort: string
  /** The toggle that opens the itemized list of what the issue will carry, with how many things go. */
  carriesToggle: (n: number) => string
  /** The toggle without a destination, opening the context tick boxes, with how many are ticked. */
  alsoSharedToggle: (n: number) => string
  /** The lead-in of the list once it is open. */
  carriesLead: string
  /** The plain box shown when the sheet itself could not be fetched: why it is plain, once it is kept, and when it is not. */
  plainWhy: string
  plainKept: string
  plainNotKept: string
}

export const DEFAULT_STRINGS: Strings = {
  entry: 'Suggest a change',
  reportProblem: 'Report a problem',
  signedOut: 'Sign in to suggest a change.',
  signedOutMine: 'Sign in to see your suggestions.',
  sheetTitle: 'Suggest a change',
  close: 'Close',
  kindLegend: 'What kind?',
  kindChange: 'Change something',
  kindBroken: 'Something is broken',
  kindFeedback: 'Just feedback',
  brokenHappened: 'What happened',
  brokenExpected: 'What you expected',
  brokenSteps: 'How to make it happen again',
  optional: 'optional',
  sayItLegend: 'Say it',
  sayItLabel: 'Your suggestion',
  sayItPlaceholder: 'What would you change? Type it, or tap the microphone and say it',
  sayItPlaceholderBroken: 'What happened, what you expected, and how to make it happen again. Type it, or tap the microphone and say it',
  sayItPlaceholderFeedback: 'Whatever is on your mind. Type it, or tap the microphone and say it',
  showItLegend: 'Show it',
  addImages: 'Add a screenshot or photo',
  addVideo: 'Add a short video',
  takeScreenshot: 'Take a screenshot of this screen',
  remove: 'Remove',
  withLegend: 'What goes with it',
  goesTo: (owner) => `Goes to ${owner} and Pluma.`,
  includes: (parts) => `Includes ${list(parts)}.`,
  screenName: "this screen's name",
  alwaysSent: (screen, route) => `Always sent: the screen you are on (${screen}) and its address (${route}).`,
  diagAppVersion: "the app's version",
  diagAt: 'the time',
  diagScreen: 'your screen size',
  diagDevice: 'your phone type',
  include: (what) => `Include ${what}`,
  send: 'Send',
  sendHint: 'Type, say or show something first.',
  sending: 'Sending',
  sendingTitle: 'Sending your suggestion',
  sendingLine: 'It is kept on this phone until it arrives.',
  gotItTitle: 'Got it',
  gotItLine: 'You can follow it in My suggestions.',
  onMacTitle: 'On your Mac',
  notSentTitle: 'It did not send',
  openMine: 'Open My suggestions',
  retry: 'Try again',
  discard: 'Discard',
  done: 'Done',
  restored: 'Restored your unsent suggestion',
  appendLabel: 'Add to it',
  appendSend: 'Add',
  appended: 'Added.',
  mineTitle: 'My suggestions',
  mineEmptyTitle: 'Nothing sent yet',
  mineEmpty: 'You have not sent a suggestion yet.',
  mineEmptyAction: 'Suggest a change',
  back: 'Back',
  holdToTalk: 'Tap to talk',
  stopTalking: 'Tap to stop',
  micDenied: 'The microphone could not be used. You can type it instead.',
  voiceUnavailable: 'Voice notes cannot be added here',
  loading: 'Loading',
  plainWhy: 'The full form did not load. You can still say it here, in words only.',
  plainKept: 'It is kept on this phone and sends when there is a connection.',
  plainNotKept: 'It could not be kept on this phone. Copy your words before you close this.',
  voiceNotesLabel: 'Voice notes',
  attachmentsLabel: 'Attachments',
  voiceNote: (n, length) => `Voice note ${n}, ${length}`,
  voiceNoteKept: (n) => `Voice note ${n} kept.`,
  voiceNoteRemoved: 'Voice note removed.',
  hearingIt: 'Hearing it…',
  heardLater: 'The words get written out when it arrives.',
  attachmentRemoved: (name) => `${name} removed.`,
  waitingToSend: 'Waiting to send',
  sentWord: 'Sent',
  didNotSend: (reason) => `Did not send: ${reason}`,
  attachmentsSending: (sent, total) => `Sending attachments: ${sent} of ${total} sent.`,
  attachmentsAllSent: 'All attachments sent.',
  attachmentFailed: 'An attachment did not send.',
  upToImages: (n) => `Up to ${n} pictures.`,
  oneVideoOnly: 'One video at most.',
  notPicture: (name) => `${name} is not a picture.`,
  notVideo: (name) => `${name} is not a video.`,
  notAccepted: (name) => `${name} is a kind of file this app cannot take. Pictures can be JPEG, PNG, WebP, HEIC or GIF; videos can be MP4, MOV or WebM.`,
  overSize: (name, mb) => `${name} is over ${mb} MB.`,
  videoTooLong: (name, s) => `${name} is longer than ${s} seconds.`,
  videoUnreadable: (name) => `We could not check how long ${name} is. Try a shorter video.`,
  voiceTooLong: 'That recording is longer than the limit.',
  voiceTotalLimit: 'Voice notes are at their limit; type the rest.',
  screenshotFailed: 'The screenshot could not be taken.',
  couldNotOpen: 'This suggestion could not be opened.',
  couldNotLoadMine: 'Your suggestions could not be loaded.',
  updating: 'Updating',
  offlineShowingSaved: 'Could not reach the app. Showing what this phone last saw.',
  addFailed: 'That could not be added. Try again.',
  overLimit: 'Something in this suggestion is over a limit. Remove an attachment and try again.',
  stepLabel: 'Where it is',
  newMark: 'New',
  entryMoved: 'One of your suggestions has news',
  movedToast: (words, note) => (note ? `Your suggestion: ${words}. ${note}` : `Your suggestion: ${words}`),
  issueLink: (n) => `Issue #${n}`,
  withIssue: (meaning, n) => `${meaning}, issue #${n}`,
  showMore: (n) => `Show ${n} more`,
  closedToggle: (n) => `Fixed or closed (${n})`,
  openToggle: (n) => `Still open (${n})`,
  mineNoneOpen: 'Nothing you sent is still open.',
  mineNoneClosed: 'Nothing you sent is closed yet.',
  contextLegend: 'Also shared, so it can be fixed (untick anything to leave it out)',
  destinationNote: '',
  filesOn: (repo) => `Files an issue on ${repo}`,
  privateShort: 'private',
  publicShort: 'public: anyone can read it',
  carriesToggle: (n) => `What it carries (${n})`,
  alsoSharedToggle: (n) => `Also shared (${n})`,
  carriesLead: 'It will carry:',
}

export function stringsFor(words: Words): Strings {
  return { ...DEFAULT_STRINGS, ...words.text }
}

function list(parts: string[]): string {
  if (parts.length <= 1) return parts.join('')
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** The design's status word for a status; a status the contract does not know shows as itself instead of taking the list down. */
export function statusWords(status: string, owner: string): string {
  try { return wordsFor(status, { owner }) } catch { return String(status) }
}
export function statusMeaning(status: string, owner: string, issue?: unknown): string {
  try { return meaningFor(status, { owner, issue }) } catch { return '' }
}

/** The issue a report became, when it is one this module will link: a github.com address and a whole number. */
export function linkableIssue(issue: unknown): { number: number; url: string } | null {
  const i = issue as { number?: unknown; url?: unknown } | null | undefined
  if (!i || typeof i !== 'object' || !Number.isInteger(i.number) || typeof i.url !== 'string' || !i.url.startsWith('https://github.com/')) return null
  return { number: i.number as number, url: i.url }
}

export type ReceiptState = 'on-phone' | 'received' | 'on-mac'

/** The receipt's one line (design section 2). `received` is only ever asked for after the adapter said `done`. */
export function receiptWords(state: ReceiptState, _words?: Pick<Words, 'owner'>): string {
  // The relay files a report as it arrives, so nothing waits for anyone's Mac (supersuit-dev#1494).
  if (state === 'received') return 'Got it. You can follow it in My suggestions.'
  if (state === 'on-mac') return 'On your Mac.'
  return 'On this phone, waiting to send.'
}

/** An app may lower the ceilings and never raise them. */
export function effectiveCeilings(limits: Partial<typeof CEILINGS> | undefined): typeof CEILINGS {
  const out = { ...CEILINGS }
  for (const k of Object.keys(CEILINGS) as (keyof typeof CEILINGS)[]) {
    const v = limits?.[k]
    if (typeof v === 'number' && v >= 0) out[k] = Math.min(v, CEILINGS[k])
  }
  return out
}

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function lengthWords(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** A short phone type for the device diagnostic, never the whole user agent string. */
export function phoneType(): string {
  if (typeof navigator === 'undefined') return 'Unknown device'
  const ua = navigator.userAgent
  const known: [RegExp, string][] = [[/iPhone/i, 'iPhone'], [/iPad/i, 'iPad'], [/Android/i, 'Android phone'], [/Macintosh|Mac OS/i, 'Mac'], [/Windows/i, 'Windows PC'], [/Linux/i, 'Linux computer']]
  return known.find(([re]) => re.test(ua))?.[1] ?? 'Unknown device'
}

export function screenSize(): string | undefined {
  return typeof window === 'undefined' ? undefined : `${window.innerWidth}x${window.innerHeight}`
}
