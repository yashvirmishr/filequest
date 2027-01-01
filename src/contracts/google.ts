/**
 * Google Drive + Classroom linking (experimental spike).
 *
 * Kept in its own file so the spike does not touch the shared
 * `contracts/types.ts` while other agents are editing it.
 */

export interface GoogleStatus {
  connected: boolean;
  email: string | null;
  has_client_id: boolean;
  client_id: string | null;
}

export interface GoogleCourse {
  id: string;
  name: string;
  section: string | null;
  room: string | null;
  link: string | null;
}

export interface GoogleFileRef {
  id: string;
  title: string;
  link: string | null;
}

export interface GoogleMaterial {
  id: string;
  course_id: string;
  title: string;
  /** "work" for coursework, "material" for course materials. */
  kind: string;
  link: string | null;
  files: GoogleFileRef[];
}

export interface GoogleDriveFile {
  id: string;
  name: string;
  mime_type: string;
  modified_time: string | null;
}

export interface GoogleLinkApi {
  google_link_status(): Promise<GoogleStatus>;
  google_connect(clientId: string): Promise<GoogleStatus>;
  google_disconnect(): Promise<GoogleStatus>;
  google_classroom_courses(): Promise<GoogleCourse[]>;
  google_course_materials(courseId: string): Promise<GoogleMaterial[]>;
  google_drive_files(query?: string | null): Promise<GoogleDriveFile[]>;
  google_import_file(
    fileId: string,
    name?: string | null,
    folderName?: string | null,
  ): Promise<string>;
}
