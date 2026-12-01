// Category definitions. Answers live in data/answers/*.txt and are compiled by
// scripts/build_answers.py into answers.generated.ts. Rarity values there are
// starting estimates (1 = everyone says it, 100 = almost nobody does); the
// server replaces them with real find rates as players dig.
// Server only: never import this from client code.

import { ANSWERS } from "./answers.generated";
import type { Topic } from "./topics";

export type Theme = "geography" | "biology" | "culture" | "science" | "food" | "sports";

export interface ChallengeSeed {
  slug: string;
  title: string;
  level: 1 | 2 | 3; // which depth this category is dug at: deeper = harder
  theme: Theme;
  topic?: Topic; // for players' best topics; falls back to the theme
  idPrefix?: string; // answer ids and play stats come from this prompt (a preview of another prompt's list)
  prompt: string;
  noun: string;
  rules: string[];
  reject?: string[]; // close misses that never count and are never corrected to an answer
  scoringVersion: number;
  answers: string;
  since?: number; // first day number this category can be dug (default: any)
  retired?: boolean; // out of the rotation; kept so days already played still load
  retiredFrom?: number; // out of cycles that start on or after this day (see RESETS in rotation.ts)
  moveTo?: { day: number; level: 1 | 2 | 3 }; // dug at another level from this day on (days before keep `level`)
}

// The level a prompt is dug at on a given day.
export function levelOn(s: ChallengeSeed, day: number): 1 | 2 | 3 {
  return s.moveTo && day >= s.moveTo.day ? s.moveTo.level : s.level;
}

export const SEEDS: ChallengeSeed[] = [
  {
    slug: "dog-breeds",
    level: 1,
    theme: "biology",
    title: "Dog breeds",
    prompt: "Name as many dog breeds as you can.",
    noun: "dog breeds",
    rules: ["Recognized breeds only.", "Designer crosses like the labradoodle don't count."],
    scoringVersion: 1,
    answers: ANSWERS["dog-breeds"],
  },
  {
    slug: "elements",
    level: 3,
    theme: "science",
    title: "Chemical elements",
    prompt: "Name as many chemical elements as you can.",
    noun: "elements",
    rules: ["Full element names.", "Symbols like Fe or Au don't count."],
    scoringVersion: 1,
    answers: ANSWERS["elements"],
  },
  {
    slug: "african-countries",
    level: 2,
    theme: "geography",
    title: "African countries",
    prompt: "Name as many African countries as you can.",
    noun: "countries",
    rules: ["The 54 sovereign UN member states.", "Older names like Zaire still count."],
    scoringVersion: 1,
    answers: ANSWERS["african-countries"],
  },
  {
    slug: "fruits",
    level: 1,
    theme: "food",
    title: "Fruits",
    prompt: "Name as many fruits as you can.",
    noun: "fruits",
    rules: ["Culinary or botanical fruits.", "Nuts and vegetables don't count."],
    scoringVersion: 1,
    answers: ANSWERS["fruits"],
  },
  {
    slug: "instruments",
    level: 2,
    theme: "culture",
    title: "Musical instruments",
    prompt: "Name as many musical instruments as you can.",
    noun: "instruments",
    rules: ["Specific instruments, not families like 'brass'.", "Brand names don't count."],
    scoringVersion: 1,
    answers: ANSWERS["instruments"],
  },
  {
    slug: "cheeses",
    level: 2,
    theme: "food",
    title: "Cheeses",
    prompt: "Name as many cheeses as you can.",
    noun: "cheeses",
    rules: ["Named cheese varieties.", "Dishes like fondue don't count."],
    scoringVersion: 1,
    answers: ANSWERS["cheeses"],
  },
  {
    slug: "us-states",
    title: "US states",
    level: 1,
    theme: "geography",
    prompt: "Name as many US states as you can.",
    noun: "states",
    rules: ["The 50 states.", "DC and territories don't count."],
    scoringVersion: 1,
    answers: ANSWERS["us-states"],
  },
  {
    slug: "birds",
    title: "Birds",
    level: 1,
    theme: "biology",
    prompt: "Name as many kinds of birds as you can.",
    noun: "birds",
    rules: ["Common bird names.", "Fictional birds don't count."],
    scoringVersion: 1,
    answers: ANSWERS["birds"],
    moveTo: { day: 45, level: 2 },
  },
  {
    slug: "european-countries",
    title: "European countries",
    level: 2,
    theme: "geography",
    prompt: "Name as many European countries as you can.",
    noun: "countries",
    rules: ["Sovereign countries in Europe, including transcontinental ones.", "England, Scotland and Wales count as the UK."],
    scoringVersion: 1,
    answers: ANSWERS["european-countries"],
  },
  {
    slug: "dances",
    title: "Dances",
    level: 2,
    theme: "culture",
    prompt: "Name as many dances or dance styles as you can.",
    noun: "dances",
    rules: ["Named dances and dance styles.", "Song titles only count if they're a dance."],
    scoringVersion: 1,
    answers: ANSWERS["dances"],
  },
  {
    slug: "languages",
    title: "Languages",
    level: 3,
    theme: "culture",
    prompt: "Name as many languages as you can.",
    noun: "languages",
    rules: ["Real human languages, living or dead.", "Programming and fictional languages don't count."],
    scoringVersion: 1,
    answers: ANSWERS["languages"],
  },
  {
    slug: "bones",
    title: "Bones of the body",
    level: 3,
    theme: "biology",
    prompt: "Name as many bones in the human body as you can.",
    noun: "bones",
    rules: ["Anatomical or common names.", "Groups like carpals count once."],
    scoringVersion: 1,
    answers: ANSWERS["bones"],
    retiredFrom: 45, // merged into body-parts
  },
  {
    slug: "greek-myth",
    title: "Greek mythology",
    level: 3,
    theme: "culture",
    prompt: "Name as many figures from Greek mythology as you can.",
    noun: "figures",
    rules: ["Gods, titans, heroes, monsters and mortals.", "Roman names count for their Greek match."],
    scoringVersion: 1,
    answers: ANSWERS["greek-myth"],
  },
];

const more = (slug: string, level: 1 | 2 | 3, theme: Theme, title: string, noun: string, rules: string[], prompt?: string): ChallengeSeed => ({
  slug,
  level,
  theme,
  title,
  prompt: prompt ?? `Name as many ${noun} as you can.`,
  noun,
  rules,
  scoringVersion: 1,
  answers: ANSWERS[slug],
});

SEEDS.push(
  more("vegetables", 1, "food", "Vegetables", "vegetables", ["Culinary vegetables count, including beans and roots.", "Fruits like apples don't."]),
  more("olympic-sports", 1, "sports", "Olympic sports", "Olympic sports", ["Sports and events from any Summer or Winter Olympics, past or present."]),
  more("car-brands", 1, "culture", "Car brands", "car brands", ["Car makers, past or present.", "Model names like Mustang don't count."]),
  { ...more("flowers", 1, "biology", "Flowers", "flowers", ["Common names of flowering plants."]), moveTo: { day: 45, level: 2 } },
  { ...more("herbs-spices", 1, "food", "Herbs & spices", "herbs and spices", ["Single herbs, spices and named blends."]), retiredFrom: 45 },
  { ...more("cat-breeds", 2, "biology", "Cat breeds", "cat breeds", ["Recognized and well-known breeds."]), retiredFrom: 45 },
  { ...more("gemstones", 2, "science", "Gemstones & minerals", "gemstones and minerals", ["Gems and named minerals."]), retiredFrom: 45 },
  { ...more("cocktails", 2, "food", "Cocktails", "cocktails", ["Named mixed drinks.", "Plain spirits like vodka don't count."]), retiredFrom: 45 },
  { ...more("nfl-teams", 2, "sports", "NFL teams", "NFL teams", ["Current NFL teams. The nickname alone is enough."]), retiredFrom: 34 },
  more("state-capitals", 2, "geography", "US state capitals", "US state capitals", ["Capitals of the 50 states.", "Washington, D.C. isn't a state capital."]),
  { ...more("programming-languages", 2, "science", "Programming languages", "programming languages", ["Languages you can write programs in.", "Markup like HTML doesn't count."]), moveTo: { day: 45, level: 3 } },
  { ...more("dinosaurs", 3, "biology", "Dinosaurs", "dinosaurs", ["Dinosaur genera.", "Pterosaurs and sea reptiles don't count."]), retiredFrom: 45 },
  // too few that most people can name (cat breeds, gemstones, cocktails, dinosaurs and art movements too)
  { ...more("horse-breeds", 3, "biology", "Horse breeds", "horse breeds", ["Breeds and well-known types, ponies included."]), retiredFrom: 45 },
  more("snakes", 3, "biology", "Snakes", "snakes", ["Kinds of snake by common name.", "Lizards and eels don\'t count."]),
  more("constellations", 3, "science", "Constellations", "constellations", ["The 88 official constellations.", "Asterisms like the Big Dipper don't count."]),
  { ...more("egyptian-gods", 3, "culture", "Egyptian gods", "Egyptian gods", ["Gods and goddesses of ancient Egypt."]), retiredFrom: 34 },
  more("sea-creatures", 1, "biology", "Sea creatures", "sea creatures", ["Animals that live in the ocean.", "Seabirds don\'t count."]),
  more("kitchen-tools", 1, "culture", "Kitchen tools", "kitchen tools", ["Utensils, cookware and appliances used for cooking."]),
  more("clothing", 1, "culture", "Clothing", "pieces of clothing", ["Things people wear, including shoes and hats."], "Name as many pieces of clothing as you can."),
  more("candy", 1, "food", "Candy", "candies", ["Candy bars, sweets and chocolates by name or kind."], "Name as many kinds of candy as you can."),
  { ...more("world-capitals", 2, "geography", "World capitals", "capital cities", ["Capitals of the world's countries."], "Name as many capital cities as you can."), moveTo: { day: 45, level: 3 } },
  { ...more("nba-teams", 2, "sports", "NBA teams", "NBA teams", ["Current NBA teams. The nickname alone is enough."]), retiredFrom: 34 },
  { ...more("mlb-teams", 2, "sports", "MLB teams", "MLB teams", ["Current MLB teams. The nickname alone is enough."]), retiredFrom: 34 },
  { ...more("us-presidents", 2, "culture", "US presidents", "US presidents", ["Presidents of the United States. Last names work when only one president had it."]), moveTo: { day: 45, level: 3 } },
  more("music-genres", 2, "culture", "Music genres", "music genres", ["Genres and styles of music."]),
  more("board-games", 2, "culture", "Board games", "board games", ["Board games and tabletop classics, old or new."]),
  { ...more("breads-pastries", 2, "food", "Breads & pastries", "breads and pastries", ["Breads, rolls, buns and pastries from anywhere."]), retiredFrom: 45 },
  more("rivers", 3, "geography", "Rivers", "rivers", ["Rivers anywhere in the world."]),
  more("scientists", 3, "science", "Scientists", "scientists", ["Scientists, inventors and mathematicians. Last names work when unique."]),
  { ...more("norse-myth", 3, "culture", "Norse mythology", "figures, places and things from Norse mythology", ["Gods, giants, creatures, realms and treasures."], "Name as much from Norse mythology as you can."), retiredFrom: 45 },
  { ...more("art-movements", 3, "culture", "Art movements", "art movements", ["Movements, schools and styles of art."]), retiredFrom: 45 },
  { ...more("roman-gods", 3, "culture", "Roman gods", "Roman gods", ["Gods and goddesses of ancient Rome."]), retiredFrom: 34 },
  // Merged prompts that replace the single-league teams and the Egyptian and Roman gods (RESETS in rotation.ts)
  {
    ...more(
      "pro-teams",
      2,
      "sports",
      "Pro sports teams",
      "teams",
      ["Current MLB, NBA, NHL and NFL teams. The nickname alone is enough.", "A name two leagues share, like Rangers or Giants, counts once.", "Past team names count as deep cuts."],
      "Name as many MLB, NBA, NHL or NFL teams as you can.",
    ),
    since: 34,
  },
  {
    ...more(
      "gods",
      3,
      "culture",
      "Egyptian, Greek or Roman gods",
      "gods and goddesses",
      ["Gods and goddesses of ancient Egypt, Greece or Rome. Titans count.", "A name two pantheons share, like Apollo, counts once.", "Heroes and monsters don't count."],
      "Name as many Egyptian, Greek or Roman gods as you can.",
    ),
    topic: "history",
    since: 34,
    retiredFrom: 45, // Norse gods joined it as gods-and-goddesses
  },
  {
    ...more(
      "gods-and-goddesses",
      3,
      "culture",
      "Egyptian, Greek, Roman or Norse gods",
      "gods and goddesses",
      ["Gods and goddesses of ancient Egypt, Greece, Rome or the Norse. Titans count.", "A name two pantheons share, like Apollo, counts once.", "Heroes and monsters don't count."],
      "Name as many Egyptian, Greek, Roman or Norse gods as you can.",
    ),
    topic: "history",
    since: 45,
  },
  // Added 2026-12-01 (RESETS in rotation.ts)
  {
    ...more("office-objects", 1, "culture", "Things in an office", "office things", ["Things you'd find in a typical office."], "Name as many things you'd find in an office as you can."),
    topic: "everyday objects",
    since: 45,
  },
  {
    ...more("short-animals", 2, "biology", "Animals with 5 letters or fewer", "animals", ["Five letters or fewer, like cat or zebra.", "Spaces and hyphens don't count as letters."], "Name as many animals with fewer than 6 letters as you can."),
    topic: "nature",
    since: 45,
  },
  {
    ...more("body-parts", 1, "biology", "Body parts", "body parts", ["Any part of the human body: outside parts, organs, bones and muscles.", "Left and right count once."]),
    topic: "science",
    since: 45,
  },
  {
    ...more("poisonous-animals", 3, "biology", "Poisonous animals", "poisonous animals", ["Poisonous or venomous animals, like snakes, spiders and frogs.", "Plain snake or spider is too broad; name the kind."]),
    topic: "nature",
    since: 45,
  },
  // Retired 2026-11-18 for being too broad. Day 30 had already started with it.
  { ...more("jobs", 1, "culture", "Jobs", "jobs", ["Real jobs and professions, past or present."]), retired: true },
);

// Daily prompts whose theme doesn't say enough about the topic
const TOPIC_OF: Record<string, Topic> = {
  instruments: "music and art",
  dances: "music and art",
  "music-genres": "music and art",
  "art-movements": "music and art",
  languages: "language",
  bones: "science",
  "programming-languages": "science",
  "greek-myth": "history",
  "norse-myth": "history",
  "roman-gods": "history",
  "egyptian-gods": "history",
  "us-presidents": "history",
  "board-games": "sports and games",
  "car-brands": "pop culture",
  "kitchen-tools": "everyday objects",
  clothing: "everyday objects",
  jobs: "everyday objects",
};

const THEME_TOPIC: Record<Theme, Topic> = {
  geography: "geography",
  biology: "nature",
  culture: "pop culture",
  science: "science",
  food: "food",
  sports: "sports and games",
};

export function topicOfSeed(s: ChallengeSeed): Topic {
  return s.topic ?? TOPIC_OF[s.slug] ?? THEME_TOPIC[s.theme];
}
