import { matchNames, prepareNames } from "./nameSearch.js";
import { characterMainFranchiseRelation } from "./characterFranchises.js";

const preparedIndexes = new WeakMap();
/** Prepared metadata belongs only to an immutable catalog snapshot, never a query cache. */
export function prepareFranchiseSearchIndex(franchises) {
  preparedIndexes.set(
    franchises,
    franchises.map((franchise) =>
      prepareNames(franchise.name, franchise.aliases),
    ),
  );
  return franchises;
}

/** @param {import('node:sqlite').DatabaseSync} db */
export function loadMainFranchiseIndex(db) {
  const franchises = new Map();
  const rows = db
    .prepare(
      `SELECT f.id, f.display_name AS name, a.alias
      FROM franchises f LEFT JOIN franchise_aliases a
        ON a.franchise_id=f.id AND a.source='manual'
      WHERE EXISTS (SELECT 1 FROM ${characterMainFranchiseRelation(db)} m WHERE m.franchise_id=f.id)
      ORDER BY f.id, a.alias`,
    )
    .iterate();
  for (const { id, name, alias } of rows) {
    if (!franchises.has(id)) franchises.set(id, { id, name, aliases: [] });
    if (alias) franchises.get(id).aliases.push(alias);
  }
  return [...franchises.values()];
}

/** @param {{id:number,name:string,aliases:string[]}[]} franchises @param {string} input */
export function findFranchises(franchises, input) {
  return matchFranchises(franchises, input).matches;
}

/** @param {{id:number,name:string,aliases:string[]}[]} franchises @param {string} input */
export function matchFranchises(franchises, input) {
  const prepared = preparedIndexes.get(franchises);
  const ordered = franchises
    .map((franchise, index) => ({ franchise, index }))
    .sort((a, b) => a.franchise.id - b.franchise.id);
  const result = matchNames(
    ordered.map(({ franchise, index }) =>
      prepared
        ? prepared[index]
        : prepareNames(franchise.name, franchise.aliases),
    ),
    input,
    { combinedExact: true },
  );
  return {
    matches: result.indices.map((index) => ordered[index].franchise),
    matchType: result.matchType,
  };
}
