import { useCallback, useEffect, useMemo, useState } from "react";
import {
  cleanQuestions,
  type FormResponse,
  type FormSettings,
  readFormAnswers,
  readFormQuestions,
} from "@/lib/forms";
import { type FormTeam, readCategory, readCriteria, type TeamCategory } from "@/lib/form-teams";
import { createClient } from "@/lib/supabase/client";

type SettingsRow = {
  tab_id: string;
  public_token: string;
  is_open: boolean;
  closes_at: string | null;
  capacity: number | null;
  notice: string;
  questions: unknown;
  team_criteria: unknown;
};

type TeamRow = {
  id: string;
  category: unknown;
  name: string;
  note: string;
  response_ids: string[];
  leader_response_id: string | null;
  created_at: string;
};

const toTeam = (row: TeamRow): FormTeam => ({
  id: row.id,
  category: readCategory(row.category),
  name: row.name,
  note: row.note,
  responseIds: row.response_ids,
  leaderId: row.leader_response_id,
  createdAt: row.created_at,
});

type ResponseRow = { id: string; answers: unknown; created_at: string };

const SETTINGS_RETRY_MS = 1000;

let lastCreated = 0;

export type SettingsChange = Partial<
  Pick<FormSettings, "isOpen" | "closesAt" | "capacity" | "notice" | "questions" | "teamCriteria">
>;

/** 신청폼 탭의 설정과 응답. 다른 사람이 바꾸면 바로 반영한다. */
export function useForm(tabId: string, isAdmin: boolean) {
  const supabase = useMemo(() => createClient(), []);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<FormSettings | null>(null);
  const [responses, setResponses] = useState<FormResponse[]>([]);
  const [teams, setTeams] = useState<FormTeam[]>([]);
  const [error, setError] = useState("");

  const report = useCallback((failure: { message: string } | null) => {
    if (failure) setError("저장하지 못한 변경이 있습니다. 새로고침 후 다시 시도해 주세요.");
  }, []);

  const fetchSettings = useCallback(async () => {
    const { data, error: failure } = await supabase
      .from("form_settings")
      .select("tab_id, public_token, is_open, closes_at, capacity, notice, questions, team_criteria")
      .eq("tab_id", tabId)
      .maybeSingle();
    if (failure) return report(failure);
    const row = data as SettingsRow | null;
    setSettings(
      row && {
        tabId: row.tab_id,
        publicToken: row.public_token,
        isOpen: row.is_open,
        closesAt: row.closes_at,
        capacity: row.capacity,
        notice: row.notice,
        questions: readFormQuestions(row.questions),
        teamCriteria: readCriteria(row.team_criteria),
      },
    );
  }, [supabase, tabId, report]);

  const fetchResponses = useCallback(async () => {
    const { data, error: failure } = await supabase
      .from("form_responses")
      .select("id, answers, created_at")
      .eq("tab_id", tabId)
      .order("created_at");
    if (failure) return report(failure);
    setResponses(
      (data as ResponseRow[]).map((row) => ({
        id: row.id,
        answers: readFormAnswers(row.answers),
        createdAt: row.created_at,
      })),
    );
  }, [supabase, tabId, report]);

  const fetchTeams = useCallback(async () => {
    const { data, error: failure } = await supabase
      .from("form_teams")
      .select("id, category, name, note, response_ids, leader_response_id, created_at")
      .eq("tab_id", tabId)
      .order("created_at");
    if (failure) return report(failure);
    setTeams((data as TeamRow[]).map(toTeam));
  }, [supabase, tabId, report]);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve()
      .then(() => Promise.all([fetchSettings(), fetchResponses(), fetchTeams()]))
      .then(() => {
        if (!cancelled) setLoaded(true);
      });
    const filter = `tab_id=eq.${tabId}`;
    const channel = supabase
      .channel(`form:${tabId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "form_settings", filter }, fetchSettings)
      .on("postgres_changes", { event: "*", schema: "public", table: "form_responses", filter }, fetchResponses)
      .on("postgres_changes", { event: "*", schema: "public", table: "form_teams", filter }, fetchTeams)
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [supabase, tabId, fetchSettings, fetchResponses, fetchTeams]);

  // 새 신청폼 탭은 저장이 끝나기 전에 화면이 먼저 열리므로, 설정이 보일 때까지 다시 조회한다.
  useEffect(() => {
    if (!loaded || settings) return;
    const timer = setInterval(fetchSettings, SETTINGS_RETRY_MS);
    return () => clearInterval(timer);
  }, [loaded, settings, fetchSettings]);

  return {
    loaded,
    isAdmin,
    settings,
    responses,
    teams,
    error,
    updateSettings(change: SettingsChange) {
      const questions = change.questions && cleanQuestions(change.questions);
      setSettings((current) => current && { ...current, ...change, ...(questions ? { questions } : {}) });
      supabase
        .from("form_settings")
        .update({
          ...("isOpen" in change ? { is_open: change.isOpen } : {}),
          ...("closesAt" in change ? { closes_at: change.closesAt } : {}),
          ...("capacity" in change ? { capacity: change.capacity } : {}),
          ...("notice" in change ? { notice: change.notice } : {}),
          ...(questions ? { questions } : {}),
          ...("teamCriteria" in change ? { team_criteria: change.teamCriteria } : {}),
        })
        .eq("tab_id", tabId)
        .then(({ error: failure }) => report(failure));
    },
    deleteResponse(id: string) {
      setResponses((current) => current.filter((item) => item.id !== id));
      supabase
        .from("form_responses")
        .delete()
        .eq("id", id)
        .then(({ error: failure }) => report(failure));
    },
    /** 조를 만들고 id를 돌려준다. 첫 사람이 조장이 된다. */
    addTeam(category: TeamCategory, name: string, note: string, responseIds: string[]) {
      const id = crypto.randomUUID();
      const leaderId = responseIds[0] ?? null;
      // 같은 순간에 여러 조를 만들어도 만든 순서가 유지되도록 시각을 조금씩 늘린다.
      const createdAt = new Date(Math.max(Date.now(), lastCreated + 1)).toISOString();
      lastCreated = Date.parse(createdAt);
      setTeams((current) => [...current, { id, category, name, note, responseIds, leaderId, createdAt }]);
      supabase
        .from("form_teams")
        .insert({
          id,
          tab_id: tabId,
          category,
          name,
          note,
          response_ids: responseIds,
          leader_response_id: leaderId,
          created_at: createdAt,
        })
        .then(({ error: failure }) => report(failure));
      return id;
    },
    updateTeam(teamId: string, change: Partial<Pick<FormTeam, "name" | "note" | "responseIds" | "leaderId">>) {
      setTeams((current) => current.map((team) => (team.id === teamId ? { ...team, ...change } : team)));
      supabase
        .from("form_teams")
        .update({
          ...("name" in change ? { name: change.name } : {}),
          ...("note" in change ? { note: change.note } : {}),
          ...("responseIds" in change ? { response_ids: change.responseIds } : {}),
          ...("leaderId" in change ? { leader_response_id: change.leaderId } : {}),
        })
        .eq("id", teamId)
        .then(({ error: failure }) => report(failure));
    },
    deleteTeams(teamIds: string[]) {
      if (teamIds.length === 0) return;
      setTeams((current) => current.filter((team) => !teamIds.includes(team.id)));
      supabase
        .from("form_teams")
        .delete()
        .in("id", teamIds)
        .then(({ error: failure }) => report(failure));
    },
    deleteAllResponses() {
      setResponses([]);
      supabase
        .from("form_responses")
        .delete()
        .eq("tab_id", tabId)
        .then(({ error: failure }) => report(failure));
    },
  };
}

export type FormTab = ReturnType<typeof useForm>;
