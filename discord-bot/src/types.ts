import {
  ChatInputCommandInteraction,
  PermissionsBitField,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
} from 'discord.js';
import type { Client } from 'discord.js';
import type { PermissionResolvable } from 'discord.js';

export type SlashCommandData =
  | SlashCommandBuilder
  | SlashCommandOptionsOnlyBuilder;

export interface BotContext {
  client: Client;
}

export interface BotCommand {
  data: ReturnType<SlashCommandBuilder['toJSON']>;
  execute: (interaction: ChatInputCommandInteraction, ctx: BotContext) => Promise<void>;
}

export function command(
  builder: SlashCommandData,
  execute: BotCommand['execute'],
): BotCommand {
  return { data: builder.toJSON(), execute };
}

/** Safely checks a guild member's permissions (handles APIInteractionGuildMember string form). */
export function memberHasPermission(member: unknown, permission: PermissionResolvable): boolean {
  if (!member || typeof member !== 'object' || !('permissions' in member)) return false;
  const perms = (member as { permissions: unknown }).permissions;

  // Full GuildMember: permissions is a PermissionsBitField.
  if (perms instanceof PermissionsBitField) {
    return perms.has(permission);
  }

  // APIInteractionGuildMember: permissions is a decimal string bitfield (e.g. "4398046511103").
  if (typeof perms === 'string') {
    try {
      return new PermissionsBitField(BigInt(perms)).has(permission);
    } catch {
      return false;
    }
  }

  return false;
}
