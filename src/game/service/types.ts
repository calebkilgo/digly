// The contract between the game UI and whatever validates answers.
// The server (or the in-browser engine in local mode) owns the clock, the
// answer list and the scores. The client never sees a category before its
// clock starts, and never sees rarity before finish().

import type { QuickCheck } from "../rules/quickCheck";
import type { TierKey } from "../rules/scoring";

export type AttemptMode = "ranked" | "practice";
export type LevelNo = 1 | 2 | 3;

// What the home screen is allowed to know about a level: no category.
export interface LevelSlot {
  level: LevelNo;
  multiplier: number;
  levelName: string;
  scored: number;
  seconds: number;
}

export interface PublicChallenge extends LevelSlot {
  id: string; // `${day}:${level}:${slug}`
  day: number;
  theme: string;
  number: string; // "#028"
  title: string;
  prompt: string;
  noun: string;
  rules: string[];
  opensAt: number;
  closesAt: number;
  scoringVersion: number;
}

export interface Dig {
  day: number;
  number: string;
  levels: LevelSlot[];
}

export interface AttemptStart {
  attemptId: string;
  challenge: PublicChallenge;
  mode: AttemptMode;
  startedAt: number;
  expiresAt: number;
  serverNow: number; // lets the client correct for a skewed clock
  accepted: string[]; // canonical names already found, for resumed attempts
  found?: number[]; // their answer numbers, matching check.keys
  check?: QuickCheck; // instant feedback without the answer list
}

export type SubmitStatus = "accepted" | "duplicate" | "rejected" | "expired" | "empty";

export interface SubmitResult {
  status: SubmitStatus;
  canonical?: string; // display name for accepted and duplicate answers
  corrected?: boolean; // the input was auto-corrected to this answer
  num?: number; // answer number, matching AttemptStart.check
}

export interface RevealedAnswer {
  name: string;
  rarity: number; // shown score 1..100
  tier?: TierKey;
  z?: number;
  pct?: number; // share of players who find it, 0..100
  est?: boolean; // pct is still an estimate (too few players so far)
  deep?: boolean; // from the deep tail: Ruby plus the Deep cut bonus
}

export interface AttemptResult {
  attemptId: string;
  challengeId: string;
  challenge: PublicChallenge;
  mode: AttemptMode;
  level: LevelNo;
  multiplier: number;
  score: number; // sum of the scored rarest, before the level multiplier
  points: number; // score x multiplier
  top: RevealedAnswer[]; // rarest first
  accepted: RevealedAnswer[]; // submission order
  rejected: string[];
  missed: RevealedAnswer[]; // a few rare answers this attempt didn't find
  rarest: (RevealedAnswer & { found: boolean })[]; // the day's rarest answers
  finishedAt: number;
}

export type FullAnswer = RevealedAnswer & { found: boolean };

export interface DigResult {
  day: number;
  mode: AttemptMode;
  levels: AttemptResult[];
  total: number;
}

// What a player has finished, from the server, so a new device or a cleared
// browser shows the same streaks, stats and Vault as the old one.
export interface PlayerHistory {
  ranked: { day: number; score: number; unique: number; finishedAt: number }[];
  practice: { day: number; best: number; titles: string[] }[];
  vault: { game: number; best: number; titles: string[] }[];
}

// A topic the player has played enough of. strength 100 = an average digger.
export interface PlayerTopic {
  topic: string;
  plays: number;
  strength: number;
}

// Where this player stands on a day's ranked dig.
export interface DayStatus {
  dig: Dig;
  serverNow: number;
  ranked: AttemptResult[]; // finished ranked levels, in order
  next: LevelNo | null; // next ranked level to play, null when done
  total: number; // ranked points so far
}

export interface BoardRow {
  id: string;
  name: string;
  score: number;
  unique: number;
  isYou?: boolean;
  posted?: boolean; // false for a guest's own score, which isn't on the board yet
}

export interface Board {
  day: number;
  entries: BoardRow[];
  sample: boolean; // true when the board is padded with sample diggers
}

export interface ChallengeService {
  readonly kind: "remote" | "local";
  status(day: number): Promise<DayStatus>;
  // slug: admin demo category; vault: a Vault game number
  start(day: number, level: LevelNo, mode: AttemptMode, opts?: { slug?: string; vault?: number }): Promise<AttemptStart>;
  submit(attemptId: string, text: string): Promise<SubmitResult>;
  finish(attemptId: string): Promise<AttemptResult>;
  allAnswers(attemptId: string): Promise<FullAnswer[]>; // every answer for a finished level, Bronze up to Platinum, then deep cuts A to Z
  board(day: number): Promise<Board>;
  history(): Promise<PlayerHistory>;
  topics(): Promise<PlayerTopic[]>; // best topics, strongest first
  account(): Promise<Account>;
  signUp(username: string, password: string, email: string, marketing?: boolean): Promise<Account>;
  finishGoogle(username: string, marketing: boolean): Promise<Account>; // a new Google user picks a username
  verifyEmail(token: string): Promise<{ verified: boolean; mine: boolean }>;
  resendVerify(): Promise<Account>;
  setMarketing(on: boolean): Promise<Account>;
  logIn(username: string, password: string): Promise<Account>;
  logOut(): Promise<void>;
  forgotPassword(login: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<Account>;
  setEmail(email: string): Promise<Account>;
  deleteAccount(secret: string): Promise<void>; // the password, or the username for a Google-only account
  categories(): Promise<CategoryInfo[]>; // admin demo dig
  suggest(text: string): Promise<void>; // a prompt idea, guests too
  suggestions(): Promise<{ text: string; day: number; createdAt: number }[]>; // admin only
  checkout(termsVersion: string): Promise<string>; // URL of the Stripe page for Digly Unlimited; needs the purchase terms accepted
  confirmPurchase(sessionId: string): Promise<boolean>;
}

export interface CategoryInfo {
  slug: string;
  title: string;
  level: LevelNo;
}

export interface Account {
  username: string | null; // null while playing as a guest
  id?: string | null; // the account's player id, for analytics; null for guests
  admin?: boolean; // can use the testing tools
  email?: string | null; // for password resets; only shown to the account itself
  unlimited?: boolean; // owns Digly Unlimited
  emailVerified?: boolean;
  google?: boolean; // signs in with Google
  hasPassword?: boolean; // false for a Google-only account
  marketing?: boolean; // opted in to marketing emails
  googleEnabled?: boolean; // the site offers Sign in with Google
}

export class GameError extends Error {
  constructor(
    public code: "not_found" | "forbidden" | "already_played" | "locked" | "not_open" | "bad_request" | "rate_limited" | "taken" | "bad_login",
    message?: string,
  ) {
    super(message ?? code);
  }
}
