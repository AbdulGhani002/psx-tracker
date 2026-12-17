import { Schema, model, models, type InferSchemaType, type Model } from "mongoose";

// Trades sent to the Telegram bot, from the message that asks "Add this?" to
// the answer (lib/telegram/bot.ts). The rows it wrote are kept by id so Undo
// takes back exactly those. Gone by themselves after `expiresAt`.
const BotDraftSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    chatId: { type: String, required: true },
    messageId: { type: Number, default: null }, // the bot's message, edited as it goes
    // Telegram's number for the message it came from: one sent twice is
    // answered once.
    updateId: { type: Number, required: true },
    source: { type: String, default: "typed" }, // typed | paper
    rows: { type: [Schema.Types.Mixed], default: [] },
    status: { type: String, default: "open" }, // open | adding | added | undoing | undone | cancelled | failed | old
    txIds: { type: [String], default: [] },
    cashIds: { type: [String], default: [] },
    reason: { type: String, default: "" },
    addedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

BotDraftSchema.index({ userId: 1, updateId: 1 }, { unique: true });
BotDraftSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type BotDraft = InferSchemaType<typeof BotDraftSchema> & { _id: string };

export const BotDraftModel: Model<BotDraft> = (models.BotDraft as Model<BotDraft>) || model<BotDraft>("BotDraft", BotDraftSchema);
