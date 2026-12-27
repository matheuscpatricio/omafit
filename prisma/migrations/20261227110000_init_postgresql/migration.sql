-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "scope" TEXT,
    "expires" TIMESTAMP(3),
    "accessToken" TEXT NOT NULL,
    "userId" BIGINT,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "accountOwner" BOOLEAN NOT NULL DEFAULT false,
    "locale" TEXT,
    "collaborator" BOOLEAN DEFAULT false,
    "emailVerified" BOOLEAN DEFAULT false,
    "refreshToken" TEXT,
    "refreshTokenExpires" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WidgetSuggestionPairStat" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "anchorHandle" TEXT NOT NULL,
    "suggestedHandle" TEXT NOT NULL,
    "impressions" INTEGER NOT NULL DEFAULT 0,
    "stylistClicks" INTEGER NOT NULL DEFAULT 0,
    "atc" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WidgetSuggestionPairStat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WidgetStoreProfile" (
    "shop" TEXT NOT NULL,
    "audience" TEXT NOT NULL DEFAULT 'mixed',
    "priceBand" TEXT NOT NULL DEFAULT 'unknown',
    "primaryCategories" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'inferred',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WidgetStoreProfile_pkey" PRIMARY KEY ("shop")
);

-- CreateIndex
CREATE INDEX "Session_shop_idx" ON "Session"("shop");

-- CreateIndex
CREATE INDEX "WidgetSuggestionPairStat_shop_anchorHandle_idx" ON "WidgetSuggestionPairStat"("shop", "anchorHandle");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetSuggestionPairStat_shop_anchorHandle_suggestedHandle_key" ON "WidgetSuggestionPairStat"("shop", "anchorHandle", "suggestedHandle");
