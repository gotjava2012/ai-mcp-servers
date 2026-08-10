// Copyright 2026 gotjava2012
// Licensed under the Elastic License 2.0 (ELv2). See LICENSE file in the project root.
import { SlyMcpServer, z, http } from "@ai-mcp/sdk";
/**
 * Kafka MCP Server — Confluent Cloud topic management, consumer groups, and message search.
 *
 * Required env:
 *   KAFKA_BROKERS       — Confluent Cloud bootstrap servers (comma-separated)
 *   CONFLUENT_API_KEY   — Confluent Cloud API key
 *   CONFLUENT_API_SECRET — Confluent Cloud API secret
 *   SCHEMA_REGISTRY_URL — Confluent Schema Registry endpoint (optional)
 */
class KafkaServer extends SlyMcpServer {
    baseUrl;
    headers;
    constructor() {
        super({
            name: "kafka-server",
            requiredEnv: ["KAFKA_BROKERS", "CONFLUENT_API_KEY", "CONFLUENT_API_SECRET"],
        });
        const brokers = process.env.KAFKA_BROKERS || "";
        this.baseUrl = process.env.CONFLUENT_REST_URL || this.deriveRestUrl(brokers);
        this.headers = {
            "Content-Type": "application/json",
            Authorization: `Basic ${Buffer.from(`${process.env.CONFLUENT_API_KEY}:${process.env.CONFLUENT_API_SECRET}`).toString("base64")}`,
        };
        this.registerTools();
    }
    deriveRestUrl(brokers) {
        const match = brokers.match(/(pkc-[^.]+)\.[^:]+/);
        if (match) {
            return `https://${match[1]}.us-west-2.aws.confluent.cloud:443`;
        }
        return "https://localhost:8082";
    }
    registerTools() {
        this.tool({
            name: "kafka_list_topics",
            description: "List Kafka topics in the cluster",
            schema: {
                prefix: z.string().optional().describe("Filter topics by name prefix"),
            },
            handler: async ({ prefix }) => {
                const res = await http.get(`${this.baseUrl}/kafka/v3/clusters/-/topics`, this.headers);
                const body = res.json();
                let topics = body.data || [];
                if (prefix) {
                    topics = topics.filter((t) => t.topic_name?.startsWith(prefix));
                }
                return topics.map((t) => ({
                    name: t.topic_name,
                    partitions: t.partitions_count,
                    replication: t.replication_factor,
                }));
            },
        });
        this.tool({
            name: "kafka_topic_config",
            description: "Get configuration for a Kafka topic",
            schema: {
                topic: z.string().describe("Topic name"),
            },
            handler: async ({ topic }) => {
                const res = await http.get(`${this.baseUrl}/kafka/v3/clusters/-/topics/${encodeURIComponent(topic)}/configs`, this.headers);
                const body = res.json();
                return (body.data || []).map((c) => ({
                    name: c.name,
                    value: c.value,
                    source: c.source,
                }));
            },
        });
        this.tool({
            name: "kafka_consumer_groups",
            description: "List consumer groups and their states",
            schema: {
                prefix: z.string().optional().describe("Filter groups by name prefix"),
            },
            handler: async ({ prefix }) => {
                const res = await http.get(`${this.baseUrl}/kafka/v3/clusters/-/consumer-groups`, this.headers);
                const body = res.json();
                let groups = body.data || [];
                if (prefix) {
                    groups = groups.filter((g) => g.consumer_group_id?.startsWith(prefix));
                }
                return groups.map((g) => ({
                    id: g.consumer_group_id,
                    state: g.state,
                    coordinator: g.coordinator?.broker_id,
                }));
            },
        });
        this.tool({
            name: "kafka_consumer_lag",
            description: "Get consumer lag for a consumer group",
            schema: {
                groupId: z.string().describe("Consumer group ID"),
            },
            handler: async ({ groupId }) => {
                const res = await http.get(`${this.baseUrl}/kafka/v3/clusters/-/consumer-groups/${encodeURIComponent(groupId)}/lags`, this.headers);
                const body = res.json();
                return (body.data || []).map((l) => ({
                    topic: l.topic_name,
                    partition: l.partition_id,
                    currentOffset: l.current_offset,
                    logEndOffset: l.log_end_offset,
                    lag: l.lag,
                    consumerId: l.consumer_id,
                }));
            },
        });
        this.tool({
            name: "kafka_consume",
            description: "Consume messages from a topic (latest N messages for debugging)",
            schema: {
                topic: z.string().describe("Topic name"),
                partition: z.number().default(0).describe("Partition number"),
                count: z.number().default(10).describe("Number of messages to read (max 100)"),
                offset: z.enum(["earliest", "latest"]).default("latest").describe("Where to start consuming"),
            },
            handler: async ({ topic, partition, count, offset }) => {
                const limit = Math.min(count, 100);
                const res = await http.get(`${this.baseUrl}/kafka/v3/clusters/-/topics/${encodeURIComponent(topic)}/partitions/${partition}/records?offset_type=${offset}&max_records=${limit}`, this.headers);
                const records = res.json();
                return (records || []).map((r) => ({
                    offset: r.offset,
                    timestamp: r.timestamp,
                    key: r.key?.data ? Buffer.from(r.key.data, "base64").toString() : null,
                    value: r.value?.data ? Buffer.from(r.value.data, "base64").toString() : null,
                }));
            },
        });
        this.tool({
            name: "kafka_search_messages",
            description: "Search messages in a topic by key or value pattern (scans recent messages)",
            schema: {
                topic: z.string().describe("Topic name"),
                pattern: z.string().describe("Search pattern (case-insensitive substring match on key or value)"),
                maxScan: z.number().default(500).describe("Max messages to scan (default 500)"),
            },
            handler: async ({ topic, pattern, maxScan }) => {
                const limit = Math.min(maxScan, 1000);
                const res = await http.get(`${this.baseUrl}/kafka/v3/clusters/-/topics/${encodeURIComponent(topic)}/partitions/0/records?offset_type=latest&max_records=${limit}`, this.headers);
                const records = res.json();
                const regex = new RegExp(pattern, "i");
                const matches = (records || []).filter((r) => {
                    const key = r.key?.data ? Buffer.from(r.key.data, "base64").toString() : "";
                    const value = r.value?.data ? Buffer.from(r.value.data, "base64").toString() : "";
                    return regex.test(key) || regex.test(value);
                });
                return matches.map((r) => ({
                    offset: r.offset,
                    timestamp: r.timestamp,
                    key: r.key?.data ? Buffer.from(r.key.data, "base64").toString() : null,
                    value: r.value?.data ? Buffer.from(r.value.data, "base64").toString() : null,
                }));
            },
        });
    }
}
new KafkaServer().start();
