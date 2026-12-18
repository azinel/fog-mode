import fs from "node:fs/promises";
import path from "node:path";
import { ConflictError, NotFoundError, StorageError } from "../utils/errors.js";
import {
  buildCompositeKey,
  buildJourneyPk,
  fromDynamoJourneyItem,
  toDynamoJourneyItem,
} from "./journey.mapper.js";

/**
 * Persistent JSON file repository for local development without AWS credentials.
 * Uses serialized writes and atomic temp-file renames to survive restarts safely.
 */
export function createFileJourneyRepository({ filePath, logger }) {
  const resolvedPath = path.resolve(filePath);
  let writeQueue = Promise.resolve();

  function enqueue(operation) {
    const next = writeQueue.then(operation, operation);
    writeQueue = next.catch(() => {});
    return next;
  }

  async function readItems() {
    let raw;
    try {
      raw = await fs.readFile(resolvedPath, "utf8");
    } catch (err) {
      if (err?.code === "ENOENT") {
        return [];
      }
      logger?.error("Failed to read journey storage file", { err });
      throw new StorageError("Failed to read journey storage");
    }

    if (!raw.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) {
        throw new Error("Invalid journey storage structure");
      }
      return parsed.items;
    } catch (err) {
      logger?.error("Corrupted journey storage data", { err });
      throw new StorageError("Journey storage is corrupted or unreadable");
    }
  }

  async function writeItems(items) {
    const dir = path.dirname(resolvedPath);
    const tempPath = path.join(
      dir,
      `.${path.basename(resolvedPath)}.tmp-${process.pid}-${Date.now()}-${Math.random()
        .toString(16)
        .slice(2)}`
    );

    try {
      await fs.mkdir(dir, { recursive: true });
      const payload = JSON.stringify({ version: 1, items }, null, 2);
      await fs.writeFile(tempPath, payload, "utf8");
      await fs.rename(tempPath, resolvedPath);
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      logger?.error("Failed to write journey storage file", { err });
      throw new StorageError("Failed to persist journey data");
    }
  }

  return {
    async create(journey) {
      return enqueue(async () => {
        const items = await readItems();
        const pk = buildJourneyPk(journey.id);

        if (items.some((item) => item.PK === pk || item.id === journey.id)) {
          throw new ConflictError("Journey with this ID already exists");
        }

        const dynamoItem = toDynamoJourneyItem(journey);
        items.push(dynamoItem);
        await writeItems(items);
        return fromDynamoJourneyItem(dynamoItem);
      });
    },

    async findById(id) {
      return enqueue(async () => {
        const items = await readItems();
        const pk = buildJourneyPk(id);
        const found = items.find((item) => item.PK === pk || item.id === id);
        return found ? fromDynamoJourneyItem(found) : null;
      });
    },

    async findAll({ monitoringStatus, journeyDate } = {}) {
      return enqueue(async () => {
        const items = await readItems();
        return items
          .map(fromDynamoJourneyItem)
          .filter((journey) => {
            if (monitoringStatus && journey.monitoringStatus !== monitoringStatus) {
              return false;
            }
            if (journeyDate && journey.journeyDate !== journeyDate) {
              return false;
            }
            return true;
          })
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      });
    },

    async findDuplicate({
      firstTrainNumber,
      connectingTrainNumber,
      interchangeStationCode,
      journeyDate,
      excludeId,
    }) {
      return enqueue(async () => {
        const items = await readItems();
        const targetComposite = buildCompositeKey({
          firstTrainNumber,
          connectingTrainNumber,
          interchangeStationCode,
          journeyDate,
        });

        const match = items
          .map(fromDynamoJourneyItem)
          .find(
            (journey) =>
              journey.id !== excludeId &&
              journey.monitoringStatus !== "ARCHIVED" &&
              buildCompositeKey(journey) === targetComposite
          );

        return match || null;
      });
    },

    async update(id, updates, options = {}) {
      return enqueue(async () => {
        const items = await readItems();
        const pk = buildJourneyPk(id);
        const index = items.findIndex((item) => item.PK === pk || item.id === id);

        if (index === -1) {
          throw new NotFoundError(`Journey not found: ${id}`);
        }

        const existing = fromDynamoJourneyItem(items[index]);
        if (
          options?.expectedVersion !== undefined &&
          existing.version !== options.expectedVersion
        ) {
          throw new ConflictError("Journey was modified concurrently; please retry");
        }

        const updatedJourney = {
          ...existing,
          ...updates,
          id: existing.id,
          createdAt: existing.createdAt,
          version: existing.version + 1,
        };

        const dynamoItem = toDynamoJourneyItem(updatedJourney);
        items[index] = dynamoItem;
        await writeItems(items);
        return fromDynamoJourneyItem(dynamoItem);
      });
    },

    async delete(id) {
      return enqueue(async () => {
        const items = await readItems();
        const pk = buildJourneyPk(id);
        const index = items.findIndex((item) => item.PK === pk || item.id === id);

        if (index === -1) {
          throw new NotFoundError(`Journey not found: ${id}`);
        }

        const [removed] = items.splice(index, 1);
        await writeItems(items);
        return fromDynamoJourneyItem(removed);
      });
    },
  };
}
