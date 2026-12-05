import { createHash } from "node:crypto";

// 검색은 오래 걸릴 수 있어 서버 실행 제한을 늘림
export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "POST 요청만 가능합니다."
    });
  }

  try {
    const body = typeof req.body === "string"
      ? JSON.parse(req.body)
      : req.body || {};

    const {
      year,
      month,
      category,
      companion,
      note,
      eventTitle,
      venue,
      startDate,
      endDate,
      userKey,
      lang
    } = body;

    // 1. Gemini API 키 불러오기
    const apiKey =
      process.env.GEMINI_API_KEY ||
      String(userKey || "").trim();

    if (!apiKey) {
      return res.status(400).json({
        success: false,
        code: "NO_KEY",
        error: "Gemini API 키를 입력해주세요."
      });
    }

    // 2. 현재 날짜 확인
    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());

    // 3. 사용자 맞춤 검색 조건
    const searchCondition = eventTitle
      ? `
        행사명: ${eventTitle}
        장소: ${venue || ""}
        시작일: ${startDate || ""}
        종료일: ${endDate || ""}

        해당 행사의 실제 정보를 검색하고
        행사 요약과 방문 꿀팁을 제공하세요.
      `
      : `
        검색 연도: ${year || today.slice(0, 4)}
        검색 월: ${month || today.slice(5, 7) + "월"}
        관심 분야: ${category || "전체"}
        동행인: ${companion || "전체"}
        추가 조건: ${note || "없음"}

        해당 조건에 맞는 원주시의 실제
        축제, 공연, 전시, 문화행사 및
        대학 행사를 검색하고 추천하세요.
      `;

    // 4. Gemini AI 검색 프롬프트
    const prompt = `
      당신은 원주시 축제 및 문화행사 전문
      AI 큐레이터입니다.

      오늘 날짜: ${today}

      ${searchCondition}

      반드시 Google 검색을 사용하세요.

      우선 검색할 출처:
      - 원주시청: https://www.wonju.go.kr
      - 원주관광
      - 원주문화재단: https://www.wcf.or.kr
      - 강원대학교 원주캠퍼스
      - 지역 공식 행사 공고

      다음 규칙을 반드시 지키세요.

      1. 실제 검색으로 확인된 행사만 제공하세요.
      2. 존재하지 않는 행사를 만들지 마세요.
      3. 행사 날짜와 장소를 확인하세요.
      4. 날짜는 YYYY-MM-DD 형식으로 작성하세요.
      5. 출처가 불명확한 행사는 제외하세요.
      6. 최대 15개의 행사를 추천하세요.
      7. 사용자 조건에 맞는 행사를 우선 추천하세요.
      8. 관람료가 불명확하면 확인 필요라고 작성하세요.
      9. 검색 결과가 없으면 recommendations를
         빈 배열로 반환하세요.
      10. category는 축제, 공연, 전시, 대학·청년
          중 하나로 작성하세요.
      11. 답변은 ${lang === "en" ? "영어" : "한국어"}로
          작성하되 category는 한국어로 유지하세요.
      12. organizer는 가능한 경우 원주시청, 원주관광,
          원주문화재단, 대학교·지역 중 하나로 작성하세요.
      13. 공식 출처 URL은 검색에서 확인한 주소만 사용하세요.

      다음 형식의 JSON 객체만 반환하세요.
      Markdown이나 추가 설명은 작성하지 마세요.

      {
        "title": "원주 맞춤 행사 추천",
        "courseSummary": "사용자 조건에 맞는 추천 설명",
        "recommendations": [
          {
            "title": "행사명",
            "category": "공연",
            "organizer": "주최 기관",
            "startDate": "YYYY-MM-DD",
            "endDate": "YYYY-MM-DD",
            "venue": "행사 장소",
            "fee": "관람료",
            "audience": "참여 대상",
            "summary": "행사 소개",
            "aiTip": "방문 시 유용한 정보",
            "officialUrl": "공식 출처 URL",
            "instaTag": "행사해시태그",
            "naverQuery": "원주 행사명 후기"
          }
        ]
      }
    `;

    // 5. Gemini API 및 실시간 Google 검색 연동
    const models = [...new Set([
      process.env.GEMINI_MODEL || "gemini-3.8-flash",
      "gemini-3.8-flash"
    ])];

    let response;
    let geminiData;

    for (const model of models) {
      response = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/interactions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
            "Api-Revision": "2026-05-20"
          },
          body: JSON.stringify({
            model: model,
            input: prompt,
            tools: [{ type: "google_search" }]
          })
        }
      );

      geminiData = await response.json().catch(() => ({}));

      // 모델을 못 찾는 경우에만 다음 모델 시도
      if (response.status !== 404) break;
    }

    // 6. API 오류 처리
    if (!response.ok) {
      let message = "Gemini API 호출에 실패했습니다.";

      if (response.status === 400 ||
          response.status === 401 ||
          response.status === 403) {
        message = "API 키 또는 API 사용 권한을 확인해주세요.";
      }

      if (response.status === 404) {
        message = "Gemini 모델의 사용 가능 여부를 확인해주세요.";
      }

      if (response.status === 429) {
        message = "API 사용량 한도를 초과했습니다.";
      }

      const detail = String(geminiData?.error?.message || "").slice(0, 300);
      console.error("Gemini error:", response.status, detail);

      return res.status(502).json({
        success: false,
        error: `${message} (${response.status}) ${detail}`
      });
    }

    // 7. Gemini 검색 결과 및 출처 추출
    const steps = geminiData.steps || [];

    const blocks = steps
      .filter(step => step.type === "model_output")
      .flatMap(step => step.content || [])
      .filter(block => block.type === "text");

    const rawText = blocks
      .map(block => block.text || "")
      .join("\n");

    const sources = blocks
      .flatMap(block => block.annotations || [])
      .filter(item => item.type === "url_citation")
      .map(item => ({
        title: item.title || "",
        url: item.url || ""
      }));

    const searched = steps.some(step =>
      step.type === "google_search_call" ||
      step.type === "google_search_result"
    );

    // 검색이 수행되지 않았다면 실시간 결과로 처리하지 않음
    if (!searched) {
      return res.status(502).json({
        success: false,
        error: "실시간 검색이 수행되지 않았습니다."
      });
    }

    if (!rawText) {
      return res.status(500).json({
        success: false,
        error: "AI 응답이 비어 있습니다."
      });
    }

    // 8. JSON 데이터 정리
    const jsonText = rawText
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();

    const firstBrace = jsonText.indexOf("{");
    const lastBrace = jsonText.lastIndexOf("}");

    if (firstBrace === -1 || lastBrace === -1) {
      throw new Error("Invalid JSON response");
    }

    const result = JSON.parse(
      jsonText.slice(firstBrace, lastBrace + 1)
    );

    // 9. 기존 원행 달력 데이터 형식에 맞게 변환
    const validCategories = ["축제", "공연", "전시", "대학·청년"];

    const isValidDate = value => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) {
        return false;
      }

      const date = new Date(value + "T00:00:00Z");

      return !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
    };

    const safeUrl = value => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" ? url.href : "";
      } catch {
        return "";
      }
    };

    const items = Array.isArray(result.recommendations)
      ? result.recommendations
      : [];

    const recommendations = items
      .filter(event =>
        event &&
        typeof event.title === "string" &&
        event.title.trim() &&
        isValidDate(event.startDate) &&
        isValidDate(event.endDate || event.startDate) &&
        (event.endDate || event.startDate) >= event.startDate
      )
      .slice(0, 15)
      .map(event => {
        const id = createHash("sha256")
          .update(event.title + event.startDate)
          .digest("hex")
          .slice(0, 16);

        return {
          id: "ai-" + id,
          title: event.title,
          category: validCategories.includes(event.category)
            ? event.category
            : "전시",
          organizer: String(event.organizer || "확인 필요"),
          startDate: event.startDate,
          endDate: event.endDate || event.startDate,
          venue: String(event.venue || "장소 확인 필요"),
          fee: String(event.fee || "요금 확인 필요"),
          audience: String(event.audience || "확인 필요"),
          summary: String(event.summary || ""),
          aiTip: String(event.aiTip || ""),
          officialUrl: safeUrl(event.officialUrl),
          instaTag: String(event.instaTag || "원주축제"),
          naverQuery: String(
            event.naverQuery || `원주 ${event.title} 후기`
          )
        };
      });

    // 출처 표시가 빠진 응답은 버리지 않고 확인 안내를 붙임
    const sourceNote = recommendations.length > 0 && sources.length === 0
      ? (lang === "en"
        ? "⚠️ Source links are missing. Please check official announcements. "
        : "⚠️ 출처 링크가 없는 결과입니다. 공식 공고를 확인하세요. ")
      : "";

    // 10. index.html로 최종 결과 전달
    return res.status(200).json({
      success: true,
      title: result.title || "원주 맞춤 행사 추천",
      courseSummary: sourceNote + (result.courseSummary ||
        "검색 결과를 확인해주세요."),
      recommendations: recommendations,
      sources: sources,
      searchedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error("curate error:", error);

    return res.status(500).json({
      success: false,
      error: "행사 검색 또는 AI 응답 처리 중 오류가 발생했습니다."
    });
  }
}
