import { test } from "node:test";
import assert from "node:assert/strict";
import { europeanaArtwork } from "../src/museums/europeana.js";

const item = {
  id: "/2048128/item_ABC",
  title: ["Winter Landscape"],
  dcCreator: ["http://data.europeana.eu/agent/1", "Anton Mauve (1838-1888)"],
  edmIsShownBy: ["http://www.webumenia.sk/dielo/nahlad/SVK:SNG.O_1/800"],
  edmPreview: ["https://api.europeana.eu/thumbnail/v2/url.json?uri=x"],
  rights: ["http://creativecommons.org/publicdomain/mark/1.0/"],
  year: ["1880"],
  dataProvider: ["Slovak national gallery"],
};

test("maps a public-domain item", () => {
  const a = europeanaArtwork(item)!;
  assert.equal(a.id, "europeana:2048128/item_ABC");
  assert.equal(a.artist, "Anton Mauve");
  assert.equal(a.originalImageUrl, "https://www.webumenia.sk/dielo/nahlad/SVK:SNG.O_1/800");
  assert.equal(a.thumbnailUrl, "https://api.europeana.eu/thumbnail/v2/url.json?uri=x&size=w400");
  assert.equal(a.license, "Public Domain");
  assert.equal(a.sourceMuseum, "Slovak national gallery");
  assert.equal(a.sourceUrl, "https://www.europeana.eu/item/2048128/item_ABC");
});

test("CC0 rights map to CC0 license", () => {
  assert.equal(europeanaArtwork({ ...item, rights: ["http://creativecommons.org/publicdomain/zero/1.0/"] })!.license, "CC0");
});

test("rejects non-public-domain, unknown hosts and missing fields", () => {
  assert.equal(europeanaArtwork({ ...item, rights: ["http://rightsstatements.org/vocab/InC/1.0/"] }), null);
  assert.equal(europeanaArtwork({ ...item, edmIsShownBy: ["https://example.com/a.jpg"] }), null);
  assert.equal(europeanaArtwork({ ...item, edmIsShownBy: ["not a url"] }), null);
  assert.equal(europeanaArtwork({ ...item, title: undefined }), null);
});
