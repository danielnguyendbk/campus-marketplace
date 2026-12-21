export type PostStatus = 'ACTIVE' | 'HIDDEN' | 'SOLD' | 'CLOSED';

export type MyPostFilter = 'ALL' | PostStatus;

export interface MyPost {
  id: string;
  title: string;
  postType: 'SELL' | 'BUY_REQUEST';
  status: PostStatus;
  createdAt: string;
  thumbnailUrl?: string | null;
  price?: number | null;
  budgetMin?: number | null;
  budgetMax?: number | null;
}

/** A SELL post bought by the current user (`GET /me/purchases`), same shape as `/me/posts`. */
export type PurchasedPost = MyPost;

export type PostStatusChange =
  | { action: 'hide' | 'activate' }
  /** Omit `buyerId` when the item was sold outside the platform. */
  | { action: 'sold'; buyerId?: string }
  | { action: 'close'; reason: string };

export type BuyerInteraction = 'CHAT' | 'PHONE_REVEAL' | 'BOTH';

/** A user who chatted with the seller or revealed their phone (`GET /posts/{id}/buyer-candidates`). */
export interface BuyerCandidate {
  id: string;
  displayName: string;
  interaction: BuyerInteraction;
  lastInteractionAt: string;
}

export interface PostBuyer {
  id: string;
  displayName: string;
}

export interface PostCategory {
  id: string;
  name: string;
}

interface PostFields {
  title: string;
  description: string;
  categoryId: string;
  province: string;
}

interface SellDetail {
  price: number;
  condition: string;
  allowPhoneReveal: boolean;
}

interface BuyRequestDetail {
  budgetMin: number;
  budgetMax: number;
}

export type CreatePostInput = PostFields & {
  images: readonly File[];
} & (({ postType: 'SELL' } & SellDetail) | ({ postType: 'BUY_REQUEST' } & BuyRequestDetail));

export type UpdatePostInput = PostFields &
  (({ postType: 'SELL' } & SellDetail) | ({ postType: 'BUY_REQUEST' } & BuyRequestDetail));

export interface PostImage {
  id: string;
  url: string;
  sortOrder: number;
}

export type PostDetail = PostFields & {
  id: string;
  owner?: { id: string; displayName: string; reputationScore?: number };
  /** Assigned buyer of a SOLD SELL post; null when absent (the backend omits the key). */
  buyer: PostBuyer | null;
  status: PostStatus;
  createdAt: string;
  images: PostImage[];
} & (
    | { postType: 'SELL'; sellDetail: SellDetail }
    | { postType: 'BUY_REQUEST'; buyRequestDetail: BuyRequestDetail }
  );
