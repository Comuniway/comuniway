// SPDX-License-Identifier: MIT
// Copyright 2026 Alex Syrnikov <alex19srv@gmail.com>

package handler

//go:generate go run github.com/ogen-go/ogen/cmd/ogen@latest --target ./generated/ --clean ../../../config/comuniway-api.yaml

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"

	"github.com/google/uuid"
	"github.com/rs/cors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/config"
	urlencode "github.com/comuniway/comuniway/backend/internal/lib/urlEncode"
	"github.com/ogen-go/ogen/ogenerrors"

	analyticsRepo "github.com/comuniway/comuniway/backend/internal/repository/analytics"
	authRepo "github.com/comuniway/comuniway/backend/internal/repository/auth"
	categoryRepo "github.com/comuniway/comuniway/backend/internal/repository/categories"
	commentsRepo "github.com/comuniway/comuniway/backend/internal/repository/comments"
	mediaRepo "github.com/comuniway/comuniway/backend/internal/repository/media"
	postsRepo "github.com/comuniway/comuniway/backend/internal/repository/posts"
	userRepo "github.com/comuniway/comuniway/backend/internal/repository/user"

	"github.com/comuniway/comuniway/backend/internal/saga"

	analyticsService "github.com/comuniway/comuniway/backend/internal/service/analytics"
	authService "github.com/comuniway/comuniway/backend/internal/service/auth"
	categoriesService "github.com/comuniway/comuniway/backend/internal/service/categories"
	mediaService "github.com/comuniway/comuniway/backend/internal/service/media"
	postsService "github.com/comuniway/comuniway/backend/internal/service/posts"
	userService "github.com/comuniway/comuniway/backend/internal/service/user"
)

// OgenHandler implements api.Handler.
type OgenHandler struct {
	authHandler       *AuthHandler
	userHandler       *UserHandler
	postsHandler      *PostsHandler
	mediaHandler      *MediaHandler
	analyticsHandler  *AnalyticsHandler
	categoriesHandler *CategoriesHandler
	versionHandler    *VersionHandler
	api.UnimplementedHandler
}

func NewOgenHandler(
	authHandler *AuthHandler,
	userHandler *UserHandler,
	categoriesHandler *CategoriesHandler,
	postsHandler *PostsHandler,
	mediaHandler *MediaHandler,
	analyticsHandler *AnalyticsHandler,
	versionHandler *VersionHandler,
) *OgenHandler {

	return &OgenHandler{
		postsHandler:      postsHandler,
		userHandler:       userHandler,
		authHandler:       authHandler,
		categoriesHandler: categoriesHandler,
		mediaHandler:      mediaHandler,
		analyticsHandler:  analyticsHandler,
		versionHandler:    versionHandler,
	}
}

// optionalCookieSession attaches user id to GlobalContext when a valid sid cookie is present
// (for routes that do not run ogen cookie security, e.g. analytics batch ingest).
func optionalCookieSession(authR *authRepo.AuthRepo, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gc := GlobalContextFromContext(r.Context())
		if gc == nil {
			next.ServeHTTP(w, r)
			return
		}
		cookie, err := r.Cookie("sid")
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		sessionID, err := urlencode.Decode(cookie.Value)
		if err != nil || len(sessionID) == 0 {
			next.ServeHTTP(w, r)
			return
		}
		sessionUUID, err := uuid.FromBytes(sessionID)
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		userID, err := authR.GetUserIDBySessionID(r.Context(), sessionUUID)
		if err != nil {
			next.ServeHTTP(w, r)
			return
		}
		gc.SessionID = sessionUUID
		gc.UserID = userID
		gc.UserIDIsSet = true
		next.ServeHTTP(w, r)
	})
}

type securityHandler struct {
	authRepo *authRepo.AuthRepo
}

func NewSecurityHandler(authRepo *authRepo.AuthRepo) *securityHandler {
	return &securityHandler{
		authRepo: authRepo,
	}
}

func (h *securityHandler) HandleCookieAuth(
	ctx context.Context, _ api.OperationName, t api.CookieAuth) (context.Context, error) {

	op := "securityHandler.HandleCookieAuth"
	global := GlobalContextFromContext(ctx)
	if global == nil {
		return ctx, apperror.NewAuthenticationError(op, nil, "context not found")
	}
	sessionID, err := urlencode.Decode(t.APIKey)
	if err != nil {
		log.Printf("Failed decode session id from cookie: %v\n", err)
		return ctx, apperror.NewAuthenticationError(op, err, "invalid Cookie session id")
	}
	if len(sessionID) == 0 {
		log.Printf("Empty session id in cookie\n")
		return ctx, apperror.NewAuthenticationError(op, nil, "empty Cookie session id")
	}
	sessionUUID, err := uuid.FromBytes(sessionID)
	if err != nil {
		log.Printf("Failed to parse session id from cookie: %v\n", err)
		return ctx, apperror.NewAuthenticationError(op, err, "invalid Cookie session id format")
	}
	// optionalCookieSession may already have verified this cookie for the current request.
	if global.UserIDIsSet && global.SessionID == sessionUUID {
		return ctx, nil
	}
	userID, err := h.authRepo.GetUserIDBySessionID(ctx, sessionUUID)
	if err != nil {
		log.Printf("Failed to get user ID by session ID: %v\n", err)
		return ctx, apperror.NewAuthenticationError(op, err, "failed to get user ID")
	}
	global.SessionID = sessionUUID
	global.UserID = userID
	global.UserIDIsSet = true

	return ctx, nil
}

type errorHandler struct{}

func sendErrorStringMessage(w http.ResponseWriter, httpCode int, errMessage string) {
	e := api.ErrorStringMessage{
		Code:    api.ErrorStringMessageCodeErrorStringMessage,
		Message: errMessage,
	}
	w.Header().Set("Content-Type", "application/json")
	data, err := e.MarshalJSON()
	if err != nil {
		http.Error(w, http.StatusText(http.StatusInternalServerError), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(httpCode)
	_, _ = w.Write(data)
}
func (h *errorHandler) handler(ctx context.Context, w http.ResponseWriter, r *http.Request, err error) {
	// !!! errors handling order here is VERY important, because some errors can be wrapped in other errors,
	// so we need to check for more specific errors first
	if authenticationError, ok := errors.AsType[*apperror.AuthenticationError](err); ok {
		log.Printf("AuthenticationError: %v\n", authenticationError)
		sendErrorStringMessage(w, http.StatusUnauthorized, "incorrect login or password or login not exists")
		return
	}
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		sendErrorStringMessage(w, http.StatusRequestEntityTooLarge, "Request too large")
		return
	}
	if decodeRequestError, ok := errors.AsType[*ogenerrors.DecodeRequestError](err); ok {
		log.Printf("DecodeRequestError: %v\n", decodeRequestError)
		sendErrorStringMessage(w, http.StatusBadRequest, decodeRequestError.Error())
		return
	}
	if securityError, ok := errors.AsType[*ogenerrors.SecurityError](err); ok {
		// security error means request did not reach JWT or Cookie auth handlers (they returns apperror),
		// so we can return 401
		log.Printf("SecurityError: %v\n", securityError)
		sendErrorStringMessage(w, http.StatusUnauthorized, "failed to read security credentials")
		return
	}
	fmt.Printf("error handler called with error: %T %+v\n", err, err.Error())
	code := ogenerrors.ErrorCode(err)
	sendErrorStringMessage(w, code, http.StatusText(code))
}
func RegisterOgenRoutes(mux *http.ServeMux, cfg *config.AppConfig) {
	mediaR, err := mediaRepo.NewMediaRepo(cfg.Server.UploadDir)
	if err != nil {
		fmt.Printf("Failed to create media repo: %v\n", err)
		return
	}
	authR, err := authRepo.NewAuthRepo(cfg.Database.DSN())
	if err != nil {
		fmt.Printf("Failed to create auth repo: %v\n", err)
		return
	}
	userR, err := userRepo.NewUserRepo(cfg.Database.DSN())
	if err != nil {
		fmt.Printf("Failed to create storage: %v\n", err)
		return
	}
	categoryR, err := categoryRepo.NewCategoryRepo(cfg.Database.DSN())
	if err != nil {
		panic(err)
	}
	commentR, err := commentsRepo.NewCommentsRepo(cfg.Database.DSN())
	if err != nil {
		panic(err)
	}
	postsR, err := postsRepo.NewPostsRepo(cfg.Database.DSN())
	if err != nil {
		panic(err)
	}
	analyticsR, err := analyticsRepo.NewAnalyticsRepo(cfg.Database.DSN())
	if err != nil {
		panic(err)
	}

	postsSagaInstance := saga.NewPostsSaga(postsR)

	authS := authService.NewAuthService(authR, userR)
	mediaS := mediaService.NewMediaService(cfg.Server.BaseURL, mediaR)
	userS := userService.NewUserService(userR, authR, mediaS)

	categoriesS := categoriesService.NewCategoriesService(categoryR)
	postsS := postsService.NewPostsService(postsSagaInstance, postsR, commentR, userR)
	analyticsS := analyticsService.NewAnalyticsService(analyticsR)

	secure, sameSite := config.SessionCookieOpts(cfg.Server.BaseURL)
	authH := NewAuthHandler(authS, secure, sameSite)
	userH := NewUserHandler(userS)
	postsH := NewPostsHandler(postsS)
	mediaH := NewMediaHandler(mediaS)
	categoriesH := NewCategoriesHandler(categoriesS)
	analyticsH := NewAnalyticsHandler(analyticsS)
	versionH := NewVersionHandler()

	ogenHandler := NewOgenHandler(authH, userH, categoriesH, postsH, mediaH, analyticsH, versionH)
	secHandler := NewSecurityHandler(authR)

	errHandler := &errorHandler{}
	srv, err := api.NewServer(ogenHandler, secHandler, api.WithErrorHandler(errHandler.handler))
	if err != nil {
		panic(err)
	}
	apiHandler := WithGlobalContext(optionalCookieSession(authR, srv))

	if len(cfg.Server.PermittedOrigin) > 0 {
		fmt.Printf("cors enabled for origins %s\n", cfg.Server.PermittedOrigin)
		corsHandler := cors.New(cors.Options{
			AllowedOrigins:   []string{cfg.Server.PermittedOrigin},
			AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
			AllowedHeaders:   []string{"Authorization", "Content-Type"},
			AllowCredentials: true,
		})
		apiHandler = corsHandler.Handler(apiHandler)
	}
	mux.Handle("/api/", apiHandler)
	// Bound multipart parsing too, with room for the form headers.
	mux.Handle("/api/media", http.MaxBytesHandler(apiHandler, maxMediaSize+(1<<20)))
	mux.Handle("/storage/media/", apiHandler)
}

// Post handlers
func (h *OgenHandler) PostAddComment(
	ctx context.Context, req *api.PostCreateCommentRequest, params api.PostAddCommentParams) (
	api.PostAddCommentRes, error) {

	return h.postsHandler.PostAddComment(ctx, req, params)
}

func (h *OgenHandler) CategoriesList(ctx context.Context) (api.CategoriesListRes, error) {
	return h.categoriesHandler.CategoriesList(ctx)
}

func (h *OgenHandler) PostCreate(ctx context.Context, req *api.PostCreateRequest) (api.PostCreateRes, error) {
	return h.postsHandler.PostCreate(ctx, req)
}

func (h *OgenHandler) PostGet(ctx context.Context, params api.PostGetParams) (api.PostGetRes, error) {
	return h.postsHandler.PostGet(ctx, params)
}

func (h *OgenHandler) PostsList(ctx context.Context, params api.PostsListParams) (api.PostsListRes, error) {
	return h.postsHandler.PostsList(ctx, params)
}

func (h *OgenHandler) PostSetReaction(ctx context.Context, req *api.PostReactionRequest, params api.PostSetReactionParams) (api.PostSetReactionRes, error) {
	return h.postsHandler.PostSetReaction(ctx, req, params)
}

func (h *OgenHandler) TagsList(ctx context.Context, params api.TagsListParams) (api.TagsListRes, error) {
	return h.postsHandler.TagsList(ctx, params)
}

func (h *OgenHandler) MyPostStats(ctx context.Context) (api.MyPostStatsRes, error) {
	return h.postsHandler.MyPostStats(ctx)
}

func (h *OgenHandler) ForumOverview(ctx context.Context) (api.ForumOverviewRes, error) {
	return h.postsHandler.ForumOverview(ctx)
}

func (h *OgenHandler) MemberGet(ctx context.Context, params api.MemberGetParams) (api.MemberGetRes, error) {
	return h.userHandler.MemberGet(ctx, params)
}

func (h *OgenHandler) MembersList(ctx context.Context, params api.MembersListParams) (*api.MemberPage, error) {
	return h.userHandler.MembersList(ctx, params)
}

func (h *OgenHandler) ProfileUpdate(ctx context.Context, req *api.ProfileUpdateRequest) (api.ProfileUpdateRes, error) {
	return h.userHandler.ProfileUpdate(ctx, req)
}

func (h *OgenHandler) MyComments(ctx context.Context, params api.MyCommentsParams) (api.MyCommentsRes, error) {
	return h.userHandler.MyComments(ctx, params)
}

func (h *OgenHandler) MyNotifications(ctx context.Context, params api.MyNotificationsParams) (api.MyNotificationsRes, error) {
	return h.userHandler.MyNotifications(ctx, params)
}

func (h *OgenHandler) UnreadNotifications(ctx context.Context) (api.UnreadNotificationsRes, error) {
	return h.userHandler.UnreadNotifications(ctx)
}

func (h *OgenHandler) ReadNotifications(ctx context.Context, req *api.ReadNotificationsRequest) (api.ReadNotificationsRes, error) {
	return h.userHandler.ReadNotifications(ctx, req)
}

func (h *OgenHandler) PostView(ctx context.Context, params api.PostViewParams) (api.PostViewRes, error) {
	return h.postsHandler.PostView(ctx, params)
}

func (h *OgenHandler) PostReport(ctx context.Context, req *api.PostReportRequest, params api.PostReportParams) (api.PostReportRes, error) {
	return h.postsHandler.PostReport(ctx, req, params)
}

func (h *OgenHandler) MyPostDraft(ctx context.Context) (api.MyPostDraftRes, error) {
	return h.userHandler.MyPostDraft(ctx)
}

func (h *OgenHandler) SavePostDraft(ctx context.Context, req *api.PostDraftState) (api.SavePostDraftRes, error) {
	return h.userHandler.SavePostDraft(ctx, req)
}

// User handlers

func (h *OgenHandler) UserGet(ctx context.Context, params api.UserGetParams) (api.UserGetRes, error) {
	return h.userHandler.UserGet(ctx, params)
}

func (h *OgenHandler) UserMe(ctx context.Context) (api.UserMeRes, error) {
	return h.userHandler.UserMe(ctx)
}

func (h *OgenHandler) UserCreate(ctx context.Context, req *api.UserCreateRequest) (api.UserCreateRes, error) {
	return h.userHandler.UserCreate(ctx, req)
}

func (h *OgenHandler) UserUpdate(ctx context.Context, req *api.UserUpdateRequest, params api.UserUpdateParams) (api.UserUpdateRes, error) {
	return h.userHandler.UserUpdate(ctx, req, params)
}

// Auth handlers

func (h *OgenHandler) AuthLogin(ctx context.Context, req *api.AuthLoginRequest) (api.AuthLoginRes, error) {
	return h.authHandler.AuthLogin(ctx, req)
}
func (h *OgenHandler) AuthLogout(ctx context.Context) error {
	return h.authHandler.AuthLogout(ctx)
}
func (h *OgenHandler) MediaUpload(ctx context.Context, req *api.MediaUploadRequestMultipart) (api.MediaUploadRes, error) {
	return h.mediaHandler.MediaUpload(ctx, req)
}

func (h *OgenHandler) MediaGet(ctx context.Context, params api.MediaGetParams) (api.MediaGetRes, error) {
	return h.mediaHandler.MediaGet(ctx, params)
}

func (h *OgenHandler) AnalyticsVisitBatchSubmit(ctx context.Context, req *api.AnalyticsVisitBatchRequest) (api.AnalyticsVisitBatchSubmitRes, error) {
	return h.analyticsHandler.AnalyticsVisitBatchSubmit(ctx, req)
}

func (h *OgenHandler) AnalyticsMetricsGet(ctx context.Context, params api.AnalyticsMetricsGetParams) (api.AnalyticsMetricsGetRes, error) {
	return h.analyticsHandler.AnalyticsMetricsGet(ctx, params)
}

func (h *OgenHandler) VersionGet(ctx context.Context) (api.VersionGetRes, error) {
	return h.versionHandler.VersionGet(ctx)
}
