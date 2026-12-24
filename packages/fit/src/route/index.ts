// SPDX-License-Identifier: Apache-2.0

/** Route import — #89 (GPX), #2740 (TCX and FIT) — and route export — #74. */

export type { DecodedRoute } from './gpx-route';
export type { GpxRouteOutline } from './gpx-route';
export { decodeGpxRoute, gpxRouteOutline } from './gpx-route';
export { decodeTcxRoute } from './tcx-route';
export { decodeFitRoute } from './fit-route';

export type { CoursePointKind, RouteCoursePoint } from './course-point';
export { COURSE_POINT_KINDS, TCX_COURSE_POINT_TYPES } from './course-point';

export type {
  ExportableRoute,
  RouteExportFault,
  RouteExportFaultCode,
  RouteExportOptions,
  RouteExportResult,
} from './course';

export type { CappedCoursePoints } from './course';

export {
  capCoursePoints,
  COURSE_POINT_LIMIT,
  courseSampleCount,
  GRADIENT_FAULT,
  ODBL_LICENCE_URL,
  OSM_ATTRIBUTION,
  ROUTE_CREATOR,
} from './course';

export { encodeGpxRoute } from './gpx-course';

export { encodeTcxRoute, TCX_COURSE_NAME_LIMIT } from './tcx-course';

export type { FitRouteExportResult } from './fit-course';
export { encodeFitRoute } from './fit-course';
