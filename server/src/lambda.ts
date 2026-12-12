import { ApolloServer } from "@apollo/server";
import {
  handlers,
  startServerAndCreateLambdaHandler,
} from "@as-integrations/aws-lambda";
import type { Context, LambdaFunctionURLEvent } from "aws-lambda";
import { Resource } from "sst";
import { ensureDb } from "./db";
import { queryLimits } from "./queryLimits";
import { setForced } from "./realtimeFeed";
import { resolvers } from "./resolvers";
import { typeDefs } from "./schema";

const server = new ApolloServer({
  typeDefs,
  resolvers,
  introspection: true,
  validationRules: [queryLimits],
  // No file paths or SQLite messages to whoever sends a bad query
  includeStacktraceInErrorResponses: false,
});

// Called through a function URL (behind the Router at /graphql): its events have API Gateway's v2 shape
const graphql = startServerAndCreateLambdaHandler(
  server,
  handlers.createAPIGatewayProxyEventV2RequestHandler()
);

export const handler = async (event: LambdaFunctionURLEvent, context: Context) => {
  // ?fresh=1: a pull to refresh
  setForced(event.queryStringParameters?.fresh === "1");
  await ensureDb(Resource.Gtfs.name);
  return graphql(event, context, () => {});
};
