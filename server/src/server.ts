import { ApolloServer } from "@apollo/server";
import { startStandaloneServer } from "@apollo/server/standalone";
import { prepareLocalCalendar } from "./common/calendar";
import { stopTablesSql } from "./common/stopsSnapshot";
import { connection, openLocal } from "./db";
import { queryLimits } from "./queryLimits";
import { resolvers } from "./resolvers";
import { typeDefs } from "./schema";

// Local development: the API on a timetable file from disk (lambda.ts is the deployed entry)
openLocal(process.env.SQLITE_PATH ?? "timetable.sqlite");
// What an older file lacks of the import's work, as TEMP tables on this connection: the lines and directions per stop
// (about 20 s to build), and the trains' service days
if (!connection().prepare("SELECT 1 FROM sqlite_master WHERE name = 'stop_routes'").get()) {
  console.log("The timetable file has no stop_routes table: building it for this run…");
  connection().exec(stopTablesSql(true));
}
prepareLocalCalendar(connection());

const server = new ApolloServer({
  typeDefs,
  resolvers,
  validationRules: [queryLimits],
});

const port = Number(process.env.PORT || 4000);

const { url } = await startStandaloneServer(server, {
  listen: { port, host: process.env.HOST },
});

console.log(`🚀  Server ready at: ${url}`);
