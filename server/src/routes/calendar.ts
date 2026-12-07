import { Router, type Request } from 'express';
import {
  calendarTasksQuerySchema,
  createEventSchema,
  eventDetailQuerySchema,
  eventListQuerySchema,
  eventRespondSchema,
  eventTargetSchema,
  idSchema,
  updateEventSchema,
} from '@crm/shared';
import { parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import { getEventDetail, listCalendarTasks, listEvents } from '../services/calendar/read';
import { createEvent, deleteEvent, respondToEvent, updateEvent } from '../services/calendar/write';

const id = (req: Request) => parse(idSchema, req.params.id);

export const eventsRouter = Router();

eventsRouter.get('/', (req, res) => {
  res.json(listEvents(currentUser(req), parse(eventListQuerySchema, req.query)));
});

eventsRouter.post('/', (req, res) => {
  const user = currentUser(req);
  const eventId = createEvent(user, parse(createEventSchema, req.body), req);
  res.status(201).json(getEventDetail(user, eventId));
});

eventsRouter.get('/:id', (req, res) => {
  const { occurrenceStart } = parse(eventDetailQuerySchema, req.query);
  res.json(getEventDetail(currentUser(req), id(req), occurrenceStart));
});

eventsRouter.patch('/:id', (req, res) => {
  const user = currentUser(req);
  const result = updateEvent(user, id(req), parse(updateEventSchema, req.body), req);
  res.json(getEventDetail(user, result.eventId, result.occurrenceStart?.toISOString()));
});

eventsRouter.delete('/:id', (req, res) => {
  deleteEvent(currentUser(req), id(req), parse(eventTargetSchema, req.query), req);
  res.status(204).end();
});

eventsRouter.post('/:id/respond', (req, res) => {
  const user = currentUser(req);
  const { response } = parse(eventRespondSchema, req.body);
  respondToEvent(user, id(req), response, req);
  res.json(getEventDetail(user, id(req)));
});

export const calendarRouter = Router();

calendarRouter.get('/tasks', (req, res) => {
  res.json(listCalendarTasks(currentUser(req), parse(calendarTasksQuerySchema, req.query)));
});
