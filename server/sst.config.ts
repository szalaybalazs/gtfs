/// <reference path="./.sst/platform/config.d.ts" />
export default $config({
  app(input) {
    return {
      name: "gtfs",
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: input?.stage === "production",
      home: "aws",
      providers: {
        aws: { profile: process.env.AWS_PROFILE ?? "personal", region: "eu-central-1" },
      },
    };
  },
  async run() {
    // Preview stages (anything but production) deploy only the web app, with
    // /graphql proxied to the production API. No secrets, data or domain needed.
    if ($app.stage !== "production") {
      const router = new sst.aws.Router("Router");
      router.route("/graphql", "https://gtfs.szalay.me");
      router.route("/realtime", "https://gtfs.szalay.me");
      router.route("/schedule", "https://gtfs.szalay.me");
      const web = new sst.aws.StaticSite("Web", {
        path: "../web",
        build: { command: "pnpm install --filter web... && pnpm run build", output: "dist" },
        router: { instance: router },
      });
      return { url: web.url };
    }

    // schedule/: offline schedule files, re-uploaded by every import (which refreshes their age), so objects that stop being
    // referenced expire. history/ (with the manifest archive) and the timetable database are kept.
    const bucket = new sst.aws.Bucket("Gtfs", {
      lifecycle: [{ id: "schedule", prefix: "schedule/", expiresIn: "60 days" }],
      transform: {
        // The parts of an upload that never finished (an import killed while sending the database) are billed until removed,
        // and SST's lifecycle rules have no setting for it
        lifecycle: (args) => {
          args.rules = $resolve([args.rules]).apply(([rules]) => [
            ...(rules ?? []),
            { id: "abort-multipart", status: "Enabled", filter: {}, abortIncompleteMultipartUpload: { daysAfterInitiation: 1 } },
          ]);
        },
      },
      // The /schedule route below reads these files through CloudFront; nothing else in the bucket is readable by it
      policy: [{ principals: [{ type: "service", identifiers: ["cloudfront.amazonaws.com"] }], actions: ["s3:GetObject"], paths: ["schedule/*"] }],
    });
    const bkkApiKey = new sst.Secret("BkkApiKey");
    const mavAuth = new sst.Secret("MavAuth");

    // Static timetable: rebuilt in a Fargate task (gtfs-import needs the
    // native better-sqlite3 module and can run longer than Lambda's 15 min).
    // Uses the account's default VPC with public subnets, so no NAT gateway.
    const vpc = await aws.ec2.getVpc({ default: true });
    const subnets = await aws.ec2.getSubnets({
      filters: [{ name: "vpc-id", values: [vpc.id] }],
    });
    const securityGroup = await aws.ec2.getSecurityGroup({
      vpcId: vpc.id,
      name: "default",
    });
    const cluster = new sst.aws.Cluster("Cluster", {
      vpc: {
        id: vpc.id,
        securityGroups: [securityGroup.id],
        containerSubnets: subnets.ids,
        loadBalancerSubnets: subnets.ids,
      },
    });
    const importTask = new sst.aws.Task("Import", {
      cluster,
      architecture: "arm64",
      cpu: "1 vCPU",
      memory: "6 GB",
      image: { context: ".", dockerfile: "Dockerfile" },
      link: [bucket, mavAuth],
      publicIp: true,
      dev: false,
    });
    new sst.aws.CronV2("ImportSchedule", {
      task: importTask,
      schedule: "cron(0 7 ? * MON,WED,FRI *)",
      timezone: "Europe/Budapest",
    });
    // The schedule above is only the backup (it exits at once when nothing changed, and imports if a header can't be read).
    // Checks BKK / Volán / MÁV for a new timetable every 30 minutes (headers only, so effectively free) and starts the import
    // when one is published: at most 5 a day.
    const checkImport = new sst.aws.Function("CheckImport", {
      handler: "src/jobs/checkImport.handler",
      architecture: "arm64",
      timeout: "60 seconds",
      link: [bucket, mavAuth, importTask],
      // To pause imports again: environment: { IMPORT_PAUSED: "1" } here and on the Import task (the check then only reports)
    });
    new sst.aws.Cron("CheckImportSchedule", { schedule: "rate(30 minutes)", job: checkImport });

    // Failure email, without CloudWatch metrics or alarms (those cost per metric and per alarm). EventBridge rules on AWS service
    // events and SNS emails are free. Set ALERT_EMAIL when deploying to turn it on; confirm the subscription email AWS sends.
    // What the check and import do is logged as JSON lines (search the logs for "event"), and every import writes history/ to S3.
    const alertEmail = process.env.ALERT_EMAIL;
    if (alertEmail) {
      const alerts = new aws.sns.Topic("Alerts");
      new aws.sns.TopicSubscription("AlertsEmail", { topic: alerts.arn, protocol: "email", endpoint: alertEmail });
      new aws.sns.TopicPolicy("AlertsPolicy", {
        arn: alerts.arn,
        policy: alerts.arn.apply((arn) =>
          JSON.stringify({
            Version: "2012-10-17",
            Statement: [{ Effect: "Allow", Principal: { Service: "events.amazonaws.com" }, Action: "sns:Publish", Resource: arn }],
          })
        ),
      });
      // The import task stopped with a non-zero exit code (crash, out of memory, or the schedule publish failed)
      const importFailed = new aws.cloudwatch.EventRule("ImportFailedRule", {
        eventPattern: cluster.nodes.cluster.arn.apply((clusterArn) =>
          JSON.stringify({
            source: ["aws.ecs"],
            "detail-type": ["ECS Task State Change"],
            detail: { clusterArn: [clusterArn], lastStatus: ["STOPPED"], containers: { exitCode: [{ "anything-but": 0 }] } },
          })
        ),
      });
      new aws.cloudwatch.EventTarget("ImportFailedTarget", {
        rule: importFailed.name,
        arn: alerts.arn,
        inputTransformer: {
          inputPaths: { task: "$.detail.taskArn", reason: "$.detail.stoppedReason" },
          inputTemplate: '"The timetable import failed: <reason> (<task>). See its logs and history/ in S3."',
        },
      });
      // A task that never started (image pull, no capacity) has no exit code, so it needs its own rule
      const importNotStarted = new aws.cloudwatch.EventRule("ImportNotStartedRule", {
        eventPattern: cluster.nodes.cluster.arn.apply((clusterArn) =>
          JSON.stringify({
            source: ["aws.ecs"],
            "detail-type": ["ECS Task State Change"],
            detail: { clusterArn: [clusterArn], lastStatus: ["STOPPED"], stopCode: ["TaskFailedToStart"] },
          })
        ),
      });
      new aws.cloudwatch.EventTarget("ImportNotStartedTarget", {
        rule: importNotStarted.name,
        arn: alerts.arn,
        inputTransformer: {
          inputPaths: { task: "$.detail.taskArn", reason: "$.detail.stoppedReason" },
          inputTemplate: '"The timetable import did not start: <reason> (<task>)."',
        },
      });
      // Replaces the old API-requests alarm: account-wide, so keep the amount above what everything else costs
      new aws.budgets.Budget("MonthlyBudget", {
        name: "gtfs-monthly",
        budgetType: "COST",
        limitAmount: "5",
        limitUnit: "USD",
        timeUnit: "MONTHLY",
        notifications: [
          { comparisonOperator: "GREATER_THAN", threshold: 80, thresholdType: "PERCENTAGE", notificationType: "ACTUAL", subscriberEmailAddresses: [alertEmail] },
        ],
      });
    }

    // budapestgone.com (+ www): the web app at /, the GraphQL API at /graphql.
    // gtfs.szalay.me stays as an alias so existing installs (and their favourites, which are per-origin) keep working.
    // DNS records go to each name's own Route 53 zone, found by name (budapestgone.com is Z02820692S236ULT02D3;
    // a single fixed `zone` would break the szalay.me alias).
    const router = new sst.aws.Router("Router", {
      domain: {
        name: "budapestgone.com",
        aliases: ["www.budapestgone.com", "gtfs.szalay.me"],
      },
    });
    // GraphQL API: reads the timetable from S3 into /tmp, fetches realtime feeds on demand. A function URL behind the Router
    // like /realtime (API Gateway bills each request and cuts at 30 s).
    const api = new sst.aws.Function("Api", {
      handler: "src/lambda.handler",
      architecture: "arm64",
      memory: "1769 MB",
      // Room for two copies of the timetable while swapping in a new import
      storage: "6 GB",
      // A cold start downloads and unpacks the database before it answers
      timeout: "55 seconds",
      // A cap on the public URL (free): without it parallel requests scale to the account's limit, each with its own download
      concurrency: { reserved: 3 },
      link: [bucket, bkkApiKey],
      // readTimeout: the Router's default (20 s) is shorter than a cold start; 60 s is CloudFront's most
      url: { router: { instance: router, path: "/graphql", readTimeout: "60 seconds" } },
    });
    // Offline schedule: static files from S3 through CloudFront (hashed names cache for a year, manifest.json for 30 s)
    router.routeBucket("/schedule", bucket);
    // Realtime deltas for the offline schedule (GET /realtime?stops=…): no SQLite, so a small, fast cold start. A plain
    // function URL behind the Router (no API Gateway); responses cache for a few seconds in CloudFront, keyed by the stops.
    new sst.aws.Function("Realtime", {
      handler: "src/realtimeHandler.handler",
      architecture: "arm64",
      memory: "512 MB",
      timeout: "15 seconds",
      // A cap on the public URL (free, unlike provisioned concurrency): CloudFront answers repeats within 5 s
      concurrency: { reserved: 10 },
      link: [bkkApiKey],
      url: { router: { instance: router, path: "/realtime" } },
    });
    // The Android app for the owner (GET /apk form, POST /apk checks the password): the file a presigned redirect to
    // apk/budapestgone.apk in the bucket (never public). Upload a new build with:
    //   AWS_PROFILE=akos aws s3 cp app-release.apk s3://<bucket>/apk/budapestgone.apk
    // Change the password with: npx sst secret set ApkPassword <password> --stage production
    const apkPassword = new sst.Secret("ApkPassword");
    new sst.aws.Function("Apk", {
      handler: "src/apkHandler.handler",
      architecture: "arm64",
      memory: "256 MB",
      timeout: "10 seconds",
      concurrency: { reserved: 2 },
      link: [bucket, apkPassword],
      url: { router: { instance: router, path: "/apk" } },
    });
    const web = new sst.aws.StaticSite("Web", {
      path: "../web",
      build: { command: "pnpm install --filter web... && pnpm run build", output: "dist" },
      router: { instance: router },
    });

    return {
      bucket: bucket.name,
      url: web.url,
      api: api.url,
      importTask: importTask.taskDefinition,
    };
  },
});
