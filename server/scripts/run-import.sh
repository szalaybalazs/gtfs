#!/usr/bin/env bash
# Runs the timetable import now (instead of waiting for the 3-hourly schedule), even if BKK's zip looks unchanged.
# Usage: AWS_PROFILE=akos scripts/run-import.sh      Progress: aws logs tail <the log group printed below> --follow
# ALLOW_TRIP_FALL=1 in front: publish the schedule even if a pack lost more than 30% of its trips (after a "ScheduleTripFall" refusal)
# REBUILD_WALK_GRAPH=1 in front: fetch BBBike's Budapest extract (~60 MB) and rebuild the walking graph now, not when it is a month old
set -euo pipefail
EXTRA=""
if [ -n "${ALLOW_TRIP_FALL:-}" ]; then EXTRA=',{"name":"ALLOW_TRIP_FALL","value":"1"}'; fi
if [ -n "${REBUILD_WALK_GRAPH:-}" ]; then EXTRA="$EXTRA"',{"name":"REBUILD_WALK_GRAPH","value":"1"}'; fi
REGION=eu-central-1
CLUSTER=$(aws ecs list-clusters --region $REGION --query 'clusterArns[?contains(@,`gtfs-production-Cluster`)]|[0]' --output text)
TASKDEF=$(aws ecs list-task-definitions --region $REGION --family-prefix "$(basename "$CLUSTER")-Import" --sort DESC --max-items 1 --query 'taskDefinitionArns[0]' --output text)
VPC=$(aws ec2 describe-vpcs --region $REGION --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text)
SUBNETS=$(aws ec2 describe-subnets --region $REGION --filters Name=vpc-id,Values="$VPC" --query 'Subnets[].SubnetId' --output text | tr '\t' ',')
SG=$(aws ec2 describe-security-groups --region $REGION --filters Name=vpc-id,Values="$VPC" Name=group-name,Values=default --query 'SecurityGroups[0].GroupId' --output text)
CONTAINER=$(aws ecs describe-task-definition --region $REGION --task-definition "$TASKDEF" --query 'taskDefinition.containerDefinitions[0].name' --output text)
aws ecs run-task --region $REGION --cluster "$CLUSTER" --task-definition "$TASKDEF" --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[$SUBNETS],securityGroups=[$SG],assignPublicIp=ENABLED}" \
  --overrides "{\"containerOverrides\":[{\"name\":\"$CONTAINER\",\"environment\":[{\"name\":\"FORCE_IMPORT\",\"value\":\"1\"}$EXTRA]}]}" \
  --query 'tasks[0].taskArn' --output text
echo "Log group: /sst/cluster/$(basename "$CLUSTER")/... (Import)"
