import { useQueryClient } from "@tanstack/react-query";
import { meetingTypesKey } from "@/entities/meeting-type";
import { calendarApi, useApiMutation, type MeetingTypeInput } from "@/shared/api";

export function useCreateMeetingType() {
  const client = useQueryClient();
  const refreshCatalog = () => client.invalidateQueries({ queryKey: meetingTypesKey() });

  return useApiMutation({
    request: (meetingTypeInput: MeetingTypeInput) =>
      calendarApi.createMeetingType({ meetingTypeInput }),
    onSuccess: refreshCatalog,
    onError: (error) => {
      if (error.problem?.code === "meeting_type_id_taken") return refreshCatalog();
    },
  });
}
