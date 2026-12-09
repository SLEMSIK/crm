import { Router, type Request } from 'express';
import {
  createProjectSchema,
  idSchema,
  projectArchiveSchema,
  projectEventsQuerySchema,
  projectFilesQuerySchema,
  updateProjectSchema,
} from '@crm/shared';
import { parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import { listProjectEvents } from '../services/calendar/read';
import {
  createProject,
  getProject,
  getProjectByChat,
  listProjectTaskFiles,
  listProjects,
  setProjectArchived,
  updateProject,
} from '../services/projects';

const id = (req: Request) => parse(idSchema, req.params.id);

export const projectsRouter = Router();

projectsRouter.get('/', (req, res) => {
  res.json(listProjects(currentUser(req)));
});

projectsRouter.post('/', (req, res) => {
  res.status(201).json(createProject(currentUser(req), parse(createProjectSchema, req.body), req));
});

projectsRouter.get('/by-chat/:id', (req, res) => {
  res.json(getProjectByChat(currentUser(req), id(req)));
});

projectsRouter.get('/:id', (req, res) => {
  res.json(getProject(currentUser(req), id(req)));
});

projectsRouter.patch('/:id', (req, res) => {
  res.json(updateProject(currentUser(req), id(req), parse(updateProjectSchema, req.body), req));
});

projectsRouter.post('/:id/archive', (req, res) => {
  const { archived } = parse(projectArchiveSchema, req.body);
  res.json(setProjectArchived(currentUser(req), id(req), archived, req));
});

projectsRouter.get('/:id/events', (req, res) => {
  const user = currentUser(req);
  getProject(user, id(req));
  res.json(listProjectEvents(user, id(req), parse(projectEventsQuerySchema, req.query)));
});

projectsRouter.get('/:id/task-files', (req, res) => {
  res.json(
    listProjectTaskFiles(currentUser(req), id(req), parse(projectFilesQuerySchema, req.query)),
  );
});
