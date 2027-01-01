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
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/rs/cors"

	"github.com/comuniway/comuniway/backend/internal/apperror"
	api "github.com/comuniway/comuniway/backend/internal/handler/generated"
	"github.com/comuniway/comuniway/backend/internal/lib/config"
	"github.com/comuniway/comuniway/backend/internal/lib/ratelimit"
	urlencode "github.com/comuniway/comuniway/backend/internal/lib/urlEncode"
	"github.com/ogen-go/ogen/ogenerrors"

	"github.com/comuniway/comuniway/backend/internal/repository/admin"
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
	devServer         bool
	admin             *admin.Store
	accounts          *authRepo.AuthRepo
	proofs            *ratelimit.Limiter
	keys              *authRepo.Passkeys
	keyAttempts       *ratelimit.Limiter
	recovery          *ratelimit.Limiter
	reauth            *ratelimit.Limiter
	appealAttempts    *ratelimit.Limiter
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
		reauth: ratelimit.New(5, time.Minute),
		proofs: ratelimit.New(5, time.Minute), recovery: ratelimit.New(5, time.Minute),
		appealAttempts:    ratelimit.New(10, time.Minute),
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
		if err == nil && len(cookie.Value) == 22 {
			raw, err := urlencode.Decode(cookie.Value)
			if err == nil && len(raw) == 16 && urlencode.Encode(raw) == cookie.Value {
				id := uuid.UUID(raw)
				userID, err := authR.GetUserIDBySessionID(r.Context(), id)
				if err == nil {
					gc.SessionID, gc.UserID, gc.UserIDIsSet = id, userID, true
					if c := authRepo.CurrentClient(r.Context()); c != nil {
						c.Actor = userID
					}
				} else if _, invalid := errors.AsType[*apperror.AuthenticationError](err); !invalid {
					sendErrorStringMessage(w, http.StatusServiceUnavailable, "Session lookup unavailable")
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

type securityHandler struct{ accounts *authRepo.AuthRepo }

// The same lookup in optionalCookieSession serves public and protected routes.
func (h *securityHandler) HandleCookieAuth(ctx context.Context, op api.OperationName, t api.CookieAuth) (context.Context, error) {
	gc := GlobalContextFromContext(ctx)
	if c := authRepo.CurrentClient(ctx); c != nil {
		c.Operation = string(op)
	}
	if gc == nil || !gc.UserIDIsSet || t.APIKey != urlencode.Encode(gc.SessionID[:]) {
		return ctx, apperror.NewAuthenticationError("cookie", nil, "invalid or expired session")
	}
	return securityScope(ctx, h.accounts, op)
}

type errorHandler struct{ accounts *authRepo.AuthRepo }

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
	if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.Code == "P0601" {
		sendErrorStringMessage(w, http.StatusConflict, "media_unavailable")
		return
	}
	if writeSecurityError(w, err) || writeAdminError(w, err) {
		return
	}
	if writeRateLimit(w, err) {
		if h.accounts != nil {
			h.accounts.Count(ctx, "limited")
		}
		return
	}
	if _, ok := errors.AsType[*apperror.AuthenticationError](err); ok {
		sendErrorStringMessage(w, http.StatusUnauthorized, "incorrect login or password or login not exists")
		return
	}
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		sendErrorStringMessage(w, http.StatusRequestEntityTooLarge, "Request too large")
		return
	}
	if decodeErr, ok := errors.AsType[*ogenerrors.DecodeRequestError](err); ok {
		message := "Invalid account request"
		if strings.HasPrefix(r.URL.Path, "/api/admin/") {
			message = admin.ErrInvalid.Error()
		} else if !strings.HasPrefix(r.URL.Path, "/api/auth/") && !strings.HasPrefix(r.URL.Path, "/api/user") {
			message = decodeErr.Error()
		}
		sendErrorStringMessage(w, http.StatusBadRequest, message)
		return
	}
	if _, ok := errors.AsType[*ogenerrors.SecurityError](err); ok {
		sendErrorStringMessage(w, http.StatusUnauthorized, "Invalid or missing session")
		return
	}
	code := ogenerrors.ErrorCode(err)
	if code >= 500 {
		log.Printf("API error %d (%T)", code, err)
	}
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
	userS := userService.NewUserService(userR, mediaS)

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
	if adminEnabled(cfg.Server.BaseURL) {
		ogenHandler.accounts = authR
		analyticsH.sessions = true
		base, _ := url.Parse(cfg.Server.BaseURL)
		ogenHandler.devServer = base.Hostname() == "dev.comuniway.com"
		ogenHandler.keyAttempts = ratelimit.New(20, time.Minute)
		ogenHandler.keys, err = authRepo.NewPasskeys(base)
		if err != nil {
			panic(fmt.Errorf("passkey configuration: %w", err))
		}
		ogenHandler.admin, err = admin.New(cfg.Database.DSN())
		if err != nil {
			panic(err)
		}
		if err = ogenHandler.admin.IndexMedia(context.Background(), mediaR); err != nil {
			panic(fmt.Errorf("index media files: %w", err))
		}
		mediaR.Publish = func(ctx context.Context, name string, size int64, save func() error) error {
			return ogenHandler.admin.RegisterMedia(ctx, adminSession(ctx), name, GlobalContextFromContext(ctx).UploadBytes, size, save)
		}
	}
	secHandler := &securityHandler{accounts: ogenHandler.accounts}

	errHandler := &errorHandler{accounts: ogenHandler.accounts}
	srv, err := api.NewServer(ogenHandler, secHandler, api.WithErrorHandler(errHandler.handler))
	if err != nil {
		panic(err)
	}
	baseHandler := WithGlobalContext(optionalCookieSession(authR, ogenHandler.siteGate(srv)))
	if ogenHandler.accounts != nil {
		baseHandler = captureAction(baseHandler)
	}
	apiHandler := protectAccounts(cfg.Server, baseHandler, ogenHandler.accounts)
	if ogenHandler.accounts != nil {
		apiHandler = attachClient(ogenHandler.accounts, apiHandler)
	}

	if len(cfg.Server.PermittedOrigin) > 0 {
		fmt.Printf("cors enabled for origins %s\n", cfg.Server.PermittedOrigin)
		corsHandler := cors.New(cors.Options{
			AllowedOrigins:   []string{cfg.Server.PermittedOrigin},
			AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
			AllowedHeaders:   []string{"Authorization", "Content-Type", "X-Action-Proof"},
			ExposedHeaders:   []string{"Retry-After"},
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

	result, err := h.postsHandler.PostAddComment(ctx, req, params)
	if item, ok := result.(*api.PostCommentItem); ok && err == nil {
		h.admin.Observe(ctx, "comment", item.ID, 0)
	}
	return result, err
}

func (h *OgenHandler) CategoriesList(ctx context.Context) (api.CategoriesListRes, error) {
	return h.categoriesHandler.CategoriesList(ctx)
}

func (h *OgenHandler) PostCreate(ctx context.Context, req *api.PostCreateRequest) (api.PostCreateRes, error) {
	result, err := h.postsHandler.PostCreate(ctx, req)
	if item, ok := result.(*api.PostItem); ok && err == nil {
		h.admin.Observe(ctx, "post", item.ID, 0)
	}
	return result, err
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
	result, err := h.postsHandler.PostReport(ctx, req, params)
	if _, ok := result.(*api.PostReportNoContent); ok && err == nil && h.admin != nil {
		h.admin.Observe(ctx, "post", params.PostId, adminSession(ctx).UserID)
	}
	return result, err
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
	if err := h.reauth.Take(strconv.Itoa(GlobalContextFromContext(ctx).UserID)); err != nil {
		return nil, err
	}
	if c := authRepo.CurrentClient(ctx); c != nil {
		c.Code = req.Code.Value
		c.ConfirmEmail = req.ConfirmEmail.Value
	}
	result, err := h.userHandler.UserUpdate(ctx, req, params)
	if h.accounts != nil && params.UserId == securityOwner(ctx).ID {
		_, denied := result.(*api.UserUpdateForbidden)
		if denied || errors.Is(err, authRepo.ErrCode) {
			h.accounts.Attempt(ctx, params.UserId, "factor_failed")
		}
	}
	return result, err
}

// Auth handlers

func (h *OgenHandler) AuthLogin(ctx context.Context, req *api.AuthLoginRequest) (api.AuthLoginRes, error) {
	if c := authRepo.CurrentClient(ctx); c != nil {
		c.Code = req.Code.Value
	}
	return h.authHandler.AuthLogin(ctx, req, h.admin)
}
func (h *OgenHandler) AuthLogout(ctx context.Context) error {
	return h.authHandler.AuthLogout(ctx)
}
func (h *OgenHandler) AuthLogoutAll(ctx context.Context) (api.AuthLogoutAllRes, error) {
	return h.authHandler.AuthLogoutAll(ctx)
}

func (h *OgenHandler) AuthChangePassword(ctx context.Context, req *api.ChangePasswordRequest) (api.AuthChangePasswordRes, error) {
	if err := h.reauth.Take(strconv.Itoa(GlobalContextFromContext(ctx).UserID)); err != nil {
		return nil, err
	}
	if c := authRepo.CurrentClient(ctx); c != nil {
		c.Code = req.Code.Value
	}
	result, err := h.authHandler.AuthChangePassword(ctx, req)
	if _, denied := result.(*api.AuthChangePasswordForbidden); h.accounts != nil && (denied || errors.Is(err, authRepo.ErrCode)) {
		h.accounts.Attempt(ctx, securityOwner(ctx).ID, "factor_failed")
	}
	return result, err
}

func (h *OgenHandler) MediaUpload(ctx context.Context, req *api.MediaUploadRequestMultipart) (api.MediaUploadRes, error) {
	return h.mediaHandler.MediaUpload(ctx, req)
}

func (h *OgenHandler) MediaGet(ctx context.Context, params api.MediaGetParams) (api.MediaGetRes, error) {
	if h.admin != nil {
		GlobalContextFromContext(ctx).ResponseWriter.Header().Set("Cache-Control", "private, no-store")
		ok, err := h.admin.MediaAvailable(ctx, params.FileName)
		if err != nil {
			return nil, err
		}
		if !ok {
			return (*api.MediaGetNotFound)(apiError("File not found")), nil
		}
	}
	return h.mediaHandler.MediaGet(ctx, params)
}

func (h *OgenHandler) AnalyticsVisitBatchSubmit(ctx context.Context, req *api.AnalyticsVisitBatchRequest) (api.AnalyticsVisitBatchSubmitRes, error) {
	return h.analyticsHandler.AnalyticsVisitBatchSubmit(ctx, req)
}

func (h *OgenHandler) AnalyticsMetricsGet(ctx context.Context, params api.AnalyticsMetricsGetParams) (api.AnalyticsMetricsGetRes, error) {
	if err := h.admin.Check(ctx, adminSession(ctx)); err != nil {
		return nil, err
	}
	return h.analyticsHandler.AnalyticsMetricsGet(ctx, params)
}

func (h *OgenHandler) VersionGet(ctx context.Context) (api.VersionGetRes, error) {
	return h.versionHandler.VersionGet(ctx)
}
