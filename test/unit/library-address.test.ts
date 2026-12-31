import assert from "node:assert/strict";
import { createCipheriv } from "node:crypto";
import { test } from "node:test";
import {
  DIRECT,
  findLibraryAddress,
  isLibraryServer,
  parseLibraryAddress,
  throughLibrary,
  withoutLibrary,
} from "../../src/plugin/institution/address.ts";

const PAGE = { url: "https://www.nature.com/articles/s41586-021-03819-2?a=1&b=2", doi: "10.1038/s41586-021-03819-2" };

/** Where the page is with an address that the user has entered. */
async function open(input: string, page: { url: string; doi?: string } = PAGE) {
  const address = parseLibraryAddress(input);
  return address && throughLibrary(address, page);
}

async function original(input: string, url: string) {
  return withoutLibrary(parseLibraryAddress(input)!, url);
}

test("EZproxy, however the user enters its address", async () => {
  const expected = `https://login.ezproxy.example.edu/login?url=${PAGE.url}`;
  for (const input of [
    "https://login.ezproxy.example.edu/login?url=",
    " https://login.ezproxy.example.edu/login?url=https://www.jstor.org/ ",
    "https://login.ezproxy.example.edu/login?url=$@",
    "https://login.ezproxy.example.edu/login?url={url}",
    "login.ezproxy.example.edu",
    "https://www-jstor-org.ezproxy.example.edu/stable/123",
    "https://www.jstor.org.ezproxy.example.edu/stable/123",
  ]) {
    assert.equal(await open(input), expected, input);
  }
  assert.equal(
    await open("https://access.example.edu/link.n2s?url="),
    `https://access.example.edu/link.n2s?url=${PAGE.url}`,
  );
  assert.equal(
    await open("http://ezproxy.example.edu:2048/login?url="),
    `http://ezproxy.example.edu:2048/login?url=${PAGE.url}`,
  );
  assert.equal(
    await open("https://example.idm.oclc.org/login?auth=cas&url="),
    `https://example.idm.oclc.org/login?auth=cas&url=${PAGE.url}`,
  );
  for (const [input, server] of [
    ["example.idm.oclc.org", "https://example.idm.oclc.org"],
    ["http://ezproxy.example.edu", "https://ezproxy.example.edu"],
    ["http://ezproxy.example.edu:2048", "http://ezproxy.example.edu:2048"],
  ] as const) {
    assert.equal(await open(input), `${server}/login?url=${PAGE.url}`, input);
  }
});

test("addresses that want the page encoded", async () => {
  const encoded = encodeURIComponent(PAGE.url);
  assert.equal(
    await open("https://ezproxy.example.edu/login?qurl="),
    `https://ezproxy.example.edu/login?qurl=${encoded}`,
  );
  assert.equal(
    await open("https://go.openathens.net/redirector/example.edu?url="),
    `https://go.openathens.net/redirector/example.edu?url=${encoded}`,
  );
  assert.equal(
    await open("https://go.openathens.net/redirector/example.edu"),
    `https://go.openathens.net/redirector/example.edu?url=${encoded}`,
  );
  assert.equal(
    await open("https://proxy.example.edu/login?url={url}&x=1"),
    `https://proxy.example.edu/login?url=${encoded}&x=1`,
  );
});

test("services that take a DOI", async () => {
  assert.equal(
    await open("https://libkey.io/libraries/123"),
    "https://libkey.io/libraries/123/10.1038/s41586-021-03819-2",
  );
  assert.equal(
    await open("https://libkey.io/libraries/123/10.1000/182"),
    "https://libkey.io/libraries/123/10.1038/s41586-021-03819-2",
  );
  assert.equal(
    await open("https://resolver.example.edu/openurl?rft_id=info:doi/{doi}", {
      url: PAGE.url,
      doi: "10.1016/s0140-6736(20)30183-5",
    }),
    "https://resolver.example.edu/openurl?rft_id=info:doi/10.1016/s0140-6736(20)30183-5",
  );
  assert.equal(await open("https://libkey.io/libraries/123", { url: PAGE.url }), null);
});

test("WebVPN with an encrypted host", async () => {
  const key = "wrdvpnisthebest!";
  const cipher = createCipheriv("aes-128-cfb", key, key);
  const host = Buffer.from(key).toString("hex") + cipher.update("www.nature.com", "utf8", "hex") + cipher.final("hex");
  const expected = `https://webvpn.example.edu.cn/https/${host}/articles/s41586-021-03819-2?a=1&b=2`;
  assert.equal(await open("https://webvpn.example.edu.cn"), expected);
  assert.equal(await open(`https://webvpn.example.edu.cn/https/${host}/`), expected);
  assert.equal(await original("webvpn.example.edu.cn", expected), PAGE.url);
  assert.equal(await original("webvpn.example.edu.cn", "https://webvpn.example.edu.cn/login"), null);

  const long = "a-very-long-name.of-a-publisher.example.org";
  const opened = await open("webvpn.example.edu.cn", { url: `http://${long}:8080/x` });
  assert.match(opened!, /^https:\/\/webvpn\.example\.edu\.cn\/http-8080\//);
  assert.equal(await original("webvpn.example.edu.cn", opened!), `http://${long}:8080/x`);
});

test("WebVPN with the host in the name", async () => {
  const input = "https://ieeexplore-ieee-org-443.webvpn.example.edu.cn/document/1";
  assert.equal(
    await open(input),
    "https://www-nature-com-443.webvpn.example.edu.cn/articles/s41586-021-03819-2?a=1&b=2",
  );
  assert.equal(
    await original(input, "https://www-nature-com-443.webvpn.example.edu.cn/articles/x"),
    "https://www.nature.com/articles/x",
  );
  assert.equal(
    await open("https://kns-cnki-net-s.vpn.example.edu.cn:8118/", { url: "https://www.nature.com/" }),
    "https://www-nature-com-s.vpn.example.edu.cn:8118/",
  );
});

test("signing in at the publisher", async () => {
  assert.equal(await open(DIRECT), PAGE.url);
});

test("addresses that do not say how pages open", () => {
  for (const input of [
    "",
    "nonsense",
    "https://library.example.edu/",
    "https://www.example.edu/search?q=x",
    "http://",
  ]) {
    assert.equal(parseLibraryAddress(input), null, input);
  }
});

test("a page that came through EZproxy is recognized", async () => {
  const input = "https://login.ezproxy.example.edu/login?url=";
  const address = parseLibraryAddress(input)!;
  assert.equal(
    await original(input, "https://www-nature-com.ezproxy.example.edu/articles/x?y=1"),
    "https://www.nature.com/articles/x?y=1",
  );
  assert.equal(await original(input, "https://a--b-example-org.ezproxy.example.edu/"), "https://a-b.example.org/");
  assert.equal(await original(input, "https://login.ezproxy.example.edu/login"), null);
  assert.equal(await original(input, "https://sso.example.edu/idp"), null);
  assert.ok(isLibraryServer(address, "https://login.ezproxy.example.edu/login"));
  assert.ok(isLibraryServer(address, "https://ezproxy.example.edu:2048/menu"));
  assert.ok(!isLibraryServer(address, "https://www-nature-com.ezproxy.example.edu/"));
  assert.ok(!isLibraryServer(address, "https://sso.example.edu/"));
});

test("the address is found among the links of a library's page", () => {
  assert.equal(
    findLibraryAddress([
      "https://library.example.edu/hours",
      "https://login.ezproxy.example.edu/login?url=https://www.jstor.org",
      "https://login.ezproxy.example.edu/login?url=https://search.ebscohost.com",
      "https://old.example.edu/login?url=https://x.org",
      "https://libkey.io/libraries/12",
    ]),
    "https://login.ezproxy.example.edu/login?url=",
  );
  assert.equal(findLibraryAddress(["https://example.edu/login?return=1"]), null);
});
