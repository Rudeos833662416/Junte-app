import { isValidUuid } from "./comment-replies";

export type ChatMessageActionInput = {
  id: string;
  senderId: string;
  currentUserId: string;
  pending: boolean;
  deleted: boolean;
  hasMedia: boolean;
};

export type ChatMessageActionPolicy = {
  isMine: boolean;
  canReply: boolean;
  canReact: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canMarkAsRead: boolean;
  readActionRequiredForReaction: boolean;
  readActionRequiredForDelete: boolean;
};

export function getChatMessageActionPolicy(input: ChatMessageActionInput): ChatMessageActionPolicy {
  const isMine = input.senderId === input.currentUserId;
  const hasRemoteId = isValidUuid(input.id) && !input.pending;
  const available = hasRemoteId && !input.deleted;
  return {
    isMine,
    canReply: available,
    canReact: available,
    canEdit: available && isMine && !input.hasMedia,
    canDelete: available && isMine,
    canMarkAsRead: available && !isMine,
    readActionRequiredForReaction: false,
    readActionRequiredForDelete: false,
  };
}
