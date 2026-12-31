// Finds universities in a public list of library proxies. Pure functions,
// covered by unit tests. setup.ts loads the list.

import { fold } from "../library/facts.ts";
import { isSameSite, siteOf } from "./page-content.ts";

export interface University {
  name: string;
  country?: string;
  /** How its library opens a page, such as "https://login.ezproxy.example.edu/login?url=$@". */
  url: string;
}

const MAX_MATCHES = 25;
const wordsOf = (text: string): string[] => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** The universities that a name can mean, the most likely one first. "MIT" also finds the one at libproxy.mit.edu. */
export function findByName(list: University[], name: string): University[] {
  const wanted = wordsOf(name);
  if (!wanted.length) return [];
  const phrase = wanted.join(" ");
  const rank = (university: University) => {
    const found = wordsOf(university.name).join(" ");
    return found === phrase ? 0 : found.startsWith(phrase) ? 1 : found.includes(phrase) ? 2 : 3;
  };
  return list
    .filter(({ name: other, country = "", url }) => {
      const words = wordsOf(`${other} ${country} ${new URL(url).hostname}`);
      return wanted.every((word) => words.some((candidate) => candidate.startsWith(word)));
    })
    .sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, MAX_MATCHES);
}

/** The universities whose proxies belong to a website, such as library.example.edu. */
export function findBySite(list: University[], address: string): University[] {
  const [name] = siteOf(address).split(".");
  // Many universities have their proxy at OCLC, and that address only has their name in it.
  const hosted = `${name}.idm.oclc.org`;
  return list.filter(({ url }) => isSameSite(url, address) || siteOf(url) === hosted).slice(0, MAX_MATCHES);
}
