// The walking graph the scripts take from the environment:
// WALK_GRAPH=path      an OpenStreetMap extract (.osm.pbf) or a stored walking graph (jobs/walkGraph.ts, unpacked)
// OSM_ENTRANCES=path   development only: metro entrances from an Overpass answer (JSON, `node["railway"="subway_entrance"]`),
//                      for a stored graph that predates them or no graph at all; an entrance is put on the graph node
//                      that has exactly its position
import { readFileSync } from "node:fs";
import { buildWalkGraph, decodeWalkGraph, type OsmEntrance, type WalkGraph } from "../src/common/walks.ts";

export const localWalkGraph = (): { walkGraph: WalkGraph | null; osmEntrances?: OsmEntrance[] } => {
  const path = process.env.WALK_GRAPH;
  const walkGraph = path ? (path.endsWith(".pbf") ? buildWalkGraph(readFileSync(path)) : decodeWalkGraph(readFileSync(path))) : null;
  if (!process.env.OSM_ENTRANCES) return { walkGraph };
  const nodeAt = new Map<string, number>();
  if (walkGraph) for (let i = walkGraph.lat7.length - 1; i >= 0; i--) nodeAt.set(`${walkGraph.lat7[i]},${walkGraph.lon7[i]}`, i);
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  const osmEntrances: OsmEntrance[] = (JSON.parse(readFileSync(process.env.OSM_ENTRANCES, "utf8")).elements as any[])
    .filter((e) => e?.type === "node" && typeof e.lat === "number" && typeof e.lon === "number")
    .sort((a, b) => a.id - b.id)
    .map((e) => {
      const lat7 = Math.round(e.lat * 1e7), lon7 = Math.round(e.lon * 1e7);
      return { lat7, lon7, node: nodeAt.get(`${lat7},${lon7}`) ?? -1, ref: text(e.tags?.ref), refBkk: text(e.tags?.["ref:bkk"]), wheelchair: text(e.tags?.wheelchair), name: text(e.tags?.name), lift: e.tags?.highway === "elevator" || e.tags?.elevator === "yes" };
    });
  return { walkGraph, osmEntrances };
};
