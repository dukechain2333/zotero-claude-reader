// Asks the search services on the web about papers.

import { log, logError } from "../env.ts";
import { type Identifier, idOf, parseIdentifier } from "./identifiers.ts";
import { mergeResults } from "./results.ts";
import { loadServiceKey } from "./service-keys.ts";
import {
  citingRequest,
  describeRequest,
  type FoundPaper,
  lookupRequest,
  openAlexRelationRequest,
  type PaperQuery,
  readAnswer,
  readCiting,
  readReferences,
  type Relation,
  scholarRelationRequest,
  searchRequest,
  type ServiceName,
  type ServiceRequest,
} from "./sources.ts";
import { translate } from "./translate.ts";

const TIMEOUT_MS = 10_000;
/** The services ask everybody to leave some time between two requests. */
const INTERVAL_MS: Record<ServiceName, number> = {
  Crossref: 1000,
  arXiv: 3000,
  "Europe PMC": 300,
  OpenAlex: 200,
  "Semantic Scholar": 1100,
};
/** How long to leave a service alone after it has refused a request. */
const BLOCKED_MS = 5 * 60_000;
/** Crossref describes this many papers in one request. */
const DESCRIBED_AT_ONCE = 50;

/** In the order in which their details are to be trusted, see mergeResults. */
const SERVICES: ServiceName[] = ["Crossref", "arXiv", "Europe PMC", "OpenAlex", "Semantic Scholar"];

const nextAt = new Map<ServiceName, number>();
const blockedUntil = new Map<ServiceName, number>();
/** Everything that was found since Zotero has started, by each of its identifiers. */
const known = new Map<string, FoundPaper>();

const keyFor = (service: ServiceName) =>
  service === "OpenAlex" || service === "Semantic Scholar" ? loadServiceKey(service) : "";

async function send(service: ServiceName, { url, headers }: ServiceRequest): Promise<string> {
  const now = Date.now();
  if ((blockedUntil.get(service) ?? 0) > now) throw new Error(`${service} takes no requests at the moment.`);
  const at = Math.max(now, nextAt.get(service) ?? 0);
  nextAt.set(service, at + INTERVAL_MS[service]);
  if (at > now) await new Promise((resolve) => setTimeout(resolve, at - now));
  try {
    const request = await Zotero.HTTP.request("GET", url, {
      headers: headers ?? {},
      timeout: TIMEOUT_MS,
      responseType: "text",
      // The other services have an answer sooner than this one would after a pause.
      errorDelayMax: 0,
    });
    return request.response;
  } catch (error) {
    if ((error as any)?.status === 429) blockedUntil.set(service, Date.now() + BLOCKED_MS);
    throw error;
  }
}

function remember(papers: FoundPaper[]): FoundPaper[] {
  for (const paper of papers) for (const id of paper.ids) known.set(id, paper);
  return papers;
}

const read = (service: ServiceName, body: string) => readAnswer(service, body, new DOMParser());

export interface PaperList {
  papers: FoundPaper[];
  /** Services that did not answer. */
  missing: ServiceName[];
}

/** Searches with all services at the same time. */
export async function searchPapers(query: PaperQuery): Promise<PaperList> {
  const missing: ServiceName[] = [];
  const lists = await Promise.all(
    SERVICES.map(async (service) => {
      try {
        return read(service, await send(service, searchRequest(service, query, keyFor(service))));
      } catch (error) {
        log(`${service} did not answer: ${error}`);
        missing.push(service);
        return [];
      }
    }),
  );
  if (missing.length === SERVICES.length) throw new Error("None of the search services could be reached.");
  return { papers: remember(mergeResults(lists, query.text).slice(0, query.limit)), missing };
}

/** Everything that is known about a paper that Claude or a card names by an identifier. */
export async function lookUp(identifier: Identifier): Promise<FoundPaper | null> {
  const found = known.get(idOf(identifier));
  if (found) return found;
  for (const service of SERVICES) {
    const request = lookupRequest(service, identifier, keyFor(service));
    if (!request) continue;
    try {
      const [paper] = read(service, await send(service, request));
      if (paper) return remember([paper])[0]!;
    } catch (error) {
      log(`${service} does not know ${idOf(identifier)}: ${error}`);
    }
  }
  return askZotero(identifier);
}

/** Zotero also finds books, and papers with a DOI that is not from Crossref. */
async function askZotero(identifier: Identifier): Promise<FoundPaper | null> {
  const item = await translate(identifier);
  if (!item?.title) return null;
  const id = idOf(identifier);
  const year = Number(/\d{4}/.exec(item.date ?? "")?.[0]);
  const venue = item.publicationTitle || item.publisher || item.repository;
  const paper: FoundPaper = {
    id,
    ids: [id],
    title: item.title,
    authors: (item.creators ?? []).map(({ firstName, lastName }: any) =>
      [firstName, lastName].filter(Boolean).join(" "),
    ),
    ...(year ? { year } : {}),
    ...(venue ? { venue } : {}),
    ...(item.abstractNote ? { abstract: item.abstractNote } : {}),
  };
  return remember([paper])[0]!;
}

/** What is known about a paper without asking anybody. */
export const recall = (id: string): FoundPaper | undefined => known.get(id);

/** The papers that a paper cites, that cite it, or that are like it. */
export async function relatedPapers(paper: FoundPaper, relation: Relation, limit: number): Promise<FoundPaper[]> {
  const identifiers = paper.ids.map(parseIdentifier).filter((identifier) => identifier !== null);
  const doi = identifiers.find(({ kind }) => kind === "doi")?.value;

  const askScholar = async () => {
    const key = keyFor("Semantic Scholar");
    const requests = identifiers.map((one) => scholarRelationRequest(one, relation, limit, key));
    const request = requests.find((one) => one !== null);
    return request ? read("Semantic Scholar", await send("Semantic Scholar", request)) : [];
  };
  const askOpenAlex = async () => {
    const key = keyFor("OpenAlex");
    const work = identifiers.find(({ kind }) => kind === "openalex")?.value ?? (await openAlexId(identifiers, key));
    return work ? read("OpenAlex", await send("OpenAlex", openAlexRelationRequest(work, relation, limit, key))) : [];
  };
  const followReferences = async () => {
    const request = doi && lookupRequest("Crossref", { kind: "doi", value: doi });
    return request ? describe(readReferences(await send("Crossref", request)).slice(0, limit)) : [];
  };
  const followCitations = async () => (doi ? describe(readCiting(await sendToOpenCitations(doi)).slice(0, limit)) : []);
  // The title says better than anything else what a paper is about.
  const searchTitle = async () => {
    const { papers } = await searchPapers({ text: paper.title, limit: limit + 1 });
    return papers.filter(({ ids }) => !ids.some((id) => paper.ids.includes(id)));
  };

  const attempts = {
    references: [askScholar, askOpenAlex, followReferences],
    // OpenAlex has the most cited ones first, and the others only the newest ones.
    citations: [askOpenAlex, askScholar, followCitations],
    similar: [askScholar, askOpenAlex, searchTitle],
  };
  let failure: unknown = null;
  for (const attempt of attempts[relation]) {
    try {
      const papers = await attempt();
      if (papers.length) return remember(papers.slice(0, limit));
    } catch (error) {
      failure = error;
      logError(error);
    }
  }
  if (failure) throw new Error("The services that know this did not answer. Try again in a few minutes.");
  return [];
}

async function openAlexId(identifiers: Identifier[], key: string): Promise<string | undefined> {
  const request = identifiers.map((one) => lookupRequest("OpenAlex", one, key)).find((one) => one !== null);
  const [work] = request ? read("OpenAlex", await send("OpenAlex", request)) : [];
  const id = work?.ids.map(parseIdentifier).find((identifier) => identifier?.kind === "openalex");
  return id?.value;
}

async function sendToOpenCitations(doi: string): Promise<string> {
  const { url } = citingRequest(doi);
  return (await Zotero.HTTP.request("GET", url, { timeout: 2 * TIMEOUT_MS, responseType: "text" })).response;
}

/** The details of papers of which only the DOI is known, in the same order. */
async function describe(dois: string[]): Promise<FoundPaper[]> {
  const papers: FoundPaper[] = [];
  for (let start = 0; start < dois.length; start += DESCRIBED_AT_ONCE) {
    const part = dois.slice(start, start + DESCRIBED_AT_ONCE);
    papers.push(...read("Crossref", await send("Crossref", describeRequest(part))));
  }
  const position = (paper: FoundPaper) => dois.findIndex((doi) => paper.ids.includes(`doi:${doi}`));
  return papers.sort((a, b) => position(a) - position(b));
}
