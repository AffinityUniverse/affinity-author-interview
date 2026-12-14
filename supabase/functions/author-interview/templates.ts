import type { InterviewType, Question } from "./types.ts";

export const TYPE_LABELS: Record<InterviewType, string> = {
  child: "어린이",
  adult: "성인",
};

export const PHOTO_NOTE = "※ 작가 사진은 증명사진이나 프로필 사진 외에도 옆모습이 담긴 사진 등 자연스러운 일상 사진도 가능합니다.";
export const PHOTO_GUIDANCE = PHOTO_NOTE;
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_ANSWER_LENGTH = 10_000;

export const TEMPLATES: Record<InterviewType, {
  label: string;
  sourceUrl: string;
  questions: Question[];
}> = {
  child: {
    label: TYPE_LABELS.child,
    sourceUrl: "https://docs.google.com/document/d/1bajwh2yDHbnrEYzslYcr95Q0MjxpazrJe6BVvpZHRwQ",
    questions: [
      { id: "q1", text: "안녕하세요, 자기소개 부탁드립니다." },
      { id: "q2", text: "그림책 작가가 되셨는데 기분이 어떤가요?" },
      { id: "q3", text: "이번에 출간한 《저서명》 그림책은 어떤 스토리인가요?" },
      { id: "q4", text: "독자들에게 어떤 교훈을 전하고 싶었나요?" },
      { id: "q5", text: "디자인을 하면서 가장 기억에 남는 장면과 그 이유는 무엇인가요?" },
      { id: "q6", text: "선생님과 함께 그림책 만드는 과정은 어땠나요?" },
      { id: "q7", text: "앞으로 다른 그림책을 만들게 된다면, 어떤 책을 만들고 싶나요?" },
      { id: "q8", text: "마지막으로 이 책을 읽을 독자들에게 하고 싶은 이야기를 부탁드립니다." },
    ],
  },
  adult: {
    label: TYPE_LABELS.adult,
    sourceUrl: "https://docs.google.com/document/d/1Zn4Anuj49SluFq4Qfw-arK-AjdmTwyjZllovhuPEZ1w",
    questions: [
      { id: "q1", text: "안녕하세요, 자기소개 부탁드립니다." },
      { id: "q2", text: "그림책 작가가 되셨는데 기분이 어떠신가요?" },
      { id: "q3", text: "이번에 출간한 《저서명》 그림책은 어떤 스토리인가요?" },
      { id: "q4", text: "그림책을 통해 독자들에게 어떤 메시지(주제/교훈)를 전하고 싶으셨나요?" },
      { id: "q5", text: "그림책 디자인을 하면서 가장 기억에 남는 장면과 그 이유는 무엇인가요?" },
      { id: "q6", text: "어피니티 유니버스는 메타버스 공간에서 만나는 온라인 수업인데, 어떠셨나요?" },
      { id: "q7", text: "어피니티 유니버스 클래스를 다른 분들에게도 소개하고 싶다면, 어떤 이유이신가요?" },
      { id: "q8", text: "앞으로 다른 그림책도 출간할 예정이시라면, 어떤 책을 만들고 싶으신가요?" },
      { id: "q9", text: "마지막으로 이 책을 읽을 독자들에게 전하고 싶은 말씀 부탁드립니다." },
    ],
  },
};

export function personalizeQuestions(questions: Question[], bookTitle?: string): Question[] {
  return questions.map((question) => ({
    id: question.id,
    text: bookTitle
      ? question.text.replaceAll("《저서명》", () => `《${bookTitle}》`)
      : question.text,
  }));
}

export function getQuestions(type: InterviewType, bookTitle?: string): Question[] {
  return personalizeQuestions(TEMPLATES[type].questions, bookTitle);
}
