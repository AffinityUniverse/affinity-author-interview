export type InterviewType = "child" | "adult";
export type InterviewStatus = "invited" | "draft" | "submitted";

export interface Question {
  id: string;
  text: string;
}

export interface Photo {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

export interface Interview {
  id: string;
  authorName: string;
  bookTitle: string;
  type: InterviewType;
  status: InterviewStatus;
  token: string;
  answers: Record<string, string>;
  /** The questions captured when this interview was created. */
  questions?: Question[];
  photos: Photo[];
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  revision: number;
  archived?: boolean;
}

export interface Session {
  authenticated: boolean;
  user?: { name: string; email: string };
  preview?: boolean;
  accessDenied?: boolean;
}
