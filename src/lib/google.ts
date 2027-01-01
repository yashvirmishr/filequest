import { invoke } from "@tauri-apps/api/core";
import type {
  GoogleCourse,
  GoogleDriveFile,
  GoogleLinkApi,
  GoogleMaterial,
  GoogleStatus,
} from "../contracts/google";

/**
 * The Google link (experimental). Every call goes straight to the Rust module
 * `src-tauri/src/google/mod.rs`; there is no browser fallback and nothing
 * leaves the machine unless the user pressed *Connect*.
 */
export const googleApi: GoogleLinkApi = {
  google_link_status(): Promise<GoogleStatus> {
    return invoke<GoogleStatus>("google_link_status");
  },

  google_connect(clientId: string): Promise<GoogleStatus> {
    return invoke<GoogleStatus>("google_connect", { clientId });
  },

  google_disconnect(): Promise<GoogleStatus> {
    return invoke<GoogleStatus>("google_disconnect");
  },

  google_classroom_courses(): Promise<GoogleCourse[]> {
    return invoke<GoogleCourse[]>("google_classroom_courses");
  },

  google_course_materials(courseId: string): Promise<GoogleMaterial[]> {
    return invoke<GoogleMaterial[]>("google_course_materials", { courseId });
  },

  google_drive_files(query?: string | null): Promise<GoogleDriveFile[]> {
    return invoke<GoogleDriveFile[]>("google_drive_files", { query: query ?? null });
  },

  google_import_file(
    fileId: string,
    name?: string | null,
    folderName?: string | null,
  ): Promise<string> {
    return invoke<string>("google_import_file", {
      fileId,
      name: name ?? null,
      folderName: folderName ?? null,
    });
  },
};
